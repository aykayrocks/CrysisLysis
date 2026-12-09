import os, json, queue, socket, sqlite3, tempfile, threading, time, unittest, urllib.request, urllib.error
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from unittest.mock import patch
os.environ["MS_RATE"] = "100000"
os.environ["MS_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")
import medsupply as ms
ms.ACCESS = "open"   # most tests assume the open demo mode

PW = "test-pass-123"
TODAY = date.today()
def row(f, m, qty, rate, lead=10, safety=50, days=300, x=0, y=0):
    return dict(f=f, fn=f"F{f}", m=m, mn=f"M{m}", qty=qty, rate=rate, lead=lead, safety=safety, x=x, y=y,
                expiry=(TODAY + timedelta(days=days)).isoformat())

class ForeignKeyMigration(unittest.TestCase):
    LEGACY_SCHEMA = """
    CREATE TABLE facilities(id INTEGER PRIMARY KEY,name TEXT NOT NULL,x REAL NOT NULL,y REAL NOT NULL);
    CREATE TABLE medicines(id INTEGER PRIMARY KEY,name TEXT NOT NULL,lead_days INTEGER NOT NULL CHECK(lead_days>0));
    CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,pw TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN('admin','manager','researcher')),facility_id INTEGER REFERENCES facilities(id));
    CREATE TABLE inventory(id INTEGER PRIMARY KEY,facility_id INTEGER NOT NULL REFERENCES facilities(id),
      medicine_id INTEGER NOT NULL REFERENCES medicines(id),qty INTEGER NOT NULL CHECK(qty>=0),expiry TEXT NOT NULL,
      safety INTEGER NOT NULL CHECK(safety>=0),rate REAL NOT NULL CHECK(rate>=0),UNIQUE(facility_id,medicine_id));
    CREATE INDEX ix_inv_med ON inventory(medicine_id);
    CREATE TABLE consumption(facility_id INTEGER,medicine_id INTEGER,week INTEGER,qty INTEGER,
      PRIMARY KEY(facility_id,medicine_id,week)) WITHOUT ROWID;
    CREATE TABLE transfers(id INTEGER PRIMARY KEY,src INTEGER NOT NULL,dst INTEGER NOT NULL,medicine_id INTEGER NOT NULL,
      qty INTEGER NOT NULL CHECK(qty>0),status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN('proposed','executed')),
      created_by INTEGER,approved_by INTEGER);
    CREATE INDEX ix_transfers_status_test ON transfers(status);
    CREATE TABLE audit(id INTEGER PRIMARY KEY,ts TEXT NOT NULL,user_id INTEGER,action TEXT NOT NULL,detail TEXT);
    CREATE TRIGGER audit_no_upd BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
    CREATE TRIGGER audit_no_del BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
    """

    def create_legacy_database(self, path, orphan=False):
        c = sqlite3.connect(path)
        try:
            c.executescript(self.LEGACY_SCHEMA)
            c.execute("INSERT INTO facilities VALUES(1,'Facility',0,0)")
            c.execute("INSERT INTO medicines VALUES(1,'Medicine',5)")
            c.execute("INSERT INTO users VALUES(1,'user','pw','admin',1)")
            c.execute("INSERT INTO inventory(facility_id,medicine_id,qty,expiry,safety,rate) VALUES(1,1,10,'2030-01-01',1,1)")
            c.execute("INSERT INTO consumption VALUES(?,?,?,?)", (999 if orphan else 1, 1, 1, 5))
            c.execute("INSERT INTO transfers VALUES(1,1,1,1,1,'executed',1,1)")
            c.execute("INSERT INTO audit VALUES(1,'2026-01-01',1,'test','{}')")
            c.commit()
        finally:
            c.close()

    def initialize_path(self, path):
        with patch.dict(os.environ, {"MS_DB": path}):
            try:
                ms.initialize_database()
            finally:
                pool = ms._pools.pop(path, None)
                if pool:
                    while True:
                        try: pool.get_nowait().close()
                        except queue.Empty: break

    def test_existing_database_migration_preserves_rows_indexes_and_triggers(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "legacy.db")
            self.create_legacy_database(path)
            self.initialize_path(path)
            self.initialize_path(path)
            c = sqlite3.connect(path)
            try:
                self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], 1)
                self.assertEqual(c.execute("SELECT COUNT(*) FROM inventory").fetchone()[0], 1)
                self.assertEqual(c.execute("SELECT COUNT(*) FROM consumption").fetchone()[0], 1)
                self.assertEqual(c.execute("SELECT COUNT(*) FROM transfers").fetchone()[0], 1)
                self.assertEqual(c.execute("SELECT COUNT(*) FROM audit").fetchone()[0], 1)
                self.assertIsNotNone(c.execute("SELECT 1 FROM sqlite_master WHERE type='index' AND name='ix_transfers_status_test'").fetchone())
                self.assertEqual(c.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND tbl_name='audit'").fetchone()[0], 2)
                self.assertEqual(c.execute("PRAGMA foreign_key_check").fetchall(), [])
                for table, expected_count in (("consumption", 2), ("transfers", 5), ("audit", 1)):
                    self.assertEqual(len(c.execute(f'PRAGMA foreign_key_list("{table}")').fetchall()), expected_count)
            finally:
                c.close()

    def test_migration_refuses_orphans_without_rebuilding_or_dropping_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "orphan.db")
            self.create_legacy_database(path, orphan=True)
            with self.assertRaisesRegex(RuntimeError, "orphaned references exist"):
                self.initialize_path(path)
            c = sqlite3.connect(path)
            try:
                self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], 0)
                self.assertEqual(c.execute("SELECT facility_id FROM consumption").fetchone()[0], 999)
                self.assertEqual(c.execute("PRAGMA foreign_key_list(consumption)").fetchall(), [])
            finally:
                c.close()

class Engine(unittest.TestCase):
    def test_stockout_flagged_and_not_flagged(self):
        d = ms.analyze([row(1, 1, 5, 10), row(2, 1, 1000, 10)], TODAY)
        self.assertEqual([r["facility"] for r in d["risks"]], [1])
    def test_zero_rate_never_stockout(self):
        self.assertEqual(ms.analyze([row(1, 1, 0, 0)], TODAY)["risks"], [])
    def test_boundary_cover_equals_window(self):   # cover == lead+7 is not yet a risk
        self.assertEqual(ms.analyze([row(1, 1, 170, 10)], TODAY)["risks"], [])
        self.assertEqual(len(ms.analyze([row(1, 1, 169, 10)], TODAY)["risks"]), 1)
    def test_evaluation_stockout_rule_matches_operational_cover_boundary(self):
        for stock, expected in ((170, False), (169, True)):
            operational = bool(ms.analyze([row(1, 1, stock, 10, lead=10)], TODAY)["risks"])
            evaluated = ms._evaluation_stockout_risk(stock, 70, 10)
            self.assertEqual(operational, expected)
            self.assertEqual(evaluated, expected)
    def test_expiry_waste(self):
        d = ms.analyze([row(1, 1, 500, 2, days=30)], TODAY)   # uses 60 of 500 before expiry
        self.assertEqual(d["expiring"][0]["at_risk_of_waste"], 440)
    def test_expired_item_flagged(self):
        self.assertEqual(ms.analyze([row(1, 1, 5, 1, days=-2)], TODAY)["expiring"][0]["at_risk_of_waste"], 5)
    def test_redistribution_and_procurement_math(self):
        d = ms.analyze([row(1, 1, 5, 10), row(3, 1, 5000, 10, x=100)], TODAY)
        t = d["transfers"][0]; self.assertEqual((t["src"], t["dst"], t["qty"]), (3, 1, 445))   # target 450 - 5
        self.assertEqual(d["procurement"][0]["order_qty"], 0)
    def test_source_keeps_safety_and_target(self):
        d = ms.analyze([row(1, 1, 5, 10), row(3, 1, 460, 10, x=100)], TODAY)   # surplus only 10
        self.assertEqual(d["transfers"][0]["qty"], 10)
        self.assertEqual(d["procurement"][0]["order_qty"], 435)
    def test_short_shelf_life_blocks_transfer(self):
        d = ms.analyze([row(1, 1, 5, 10), row(3, 1, 5000, 10, x=100, days=10)], TODAY)
        self.assertEqual(d["transfers"], []); self.assertEqual(d["procurement"][0]["order_qty"], 445)
    def test_transit_slower_than_supplier_blocks_transfer(self):
        d = ms.analyze([row(1, 1, 5, 10, lead=3), row(3, 1, 5000, 10, lead=3, x=1000)], TODAY)
        self.assertEqual(d["transfers"], [])
    def test_pending_transfer_reduces_order(self):
        d = ms.analyze([row(1, 1, 5, 10)], TODAY, proposed=[(3, 1, 1, 100)])
        self.assertEqual(d["procurement"][0]["order_qty"], 345)
    def test_pending_outgoing_reduces_available_surplus(self):
        d = ms.analyze([row(1, 1, 5, 10), row(3, 1, 600, 10, x=100)], TODAY,
                       proposed=[(3, 2, 1, 100)])
        self.assertEqual([(t["src"], t["dst"], t["qty"]) for t in d["transfers"]], [(3, 1, 50)])
    def test_surplus_not_double_allocated(self):
        d = ms.analyze([row(1, 1, 5, 10), row(2, 1, 5, 10), row(3, 1, 600, 10, x=50)], TODAY)   # surplus 150
        self.assertEqual(sum(t["qty"] for t in d["transfers"]), 150)

class TrustedProxy(unittest.TestCase):
    def test_ignores_forwarded_header_from_untrusted_peer(self):
        self.assertEqual(ms.client_ip("198.51.100.8", "203.0.113.4", "10.0.0.0/8"), "198.51.100.8")
    def test_uses_forwarded_client_from_trusted_peer(self):
        self.assertEqual(ms.client_ip("10.1.2.3", "203.0.113.4", "10.0.0.0/8"), "203.0.113.4")
    def test_walks_trusted_proxy_chain_from_right(self):
        self.assertEqual(ms.client_ip("10.1.2.3", "203.0.113.4, 10.2.3.4", "10.0.0.0/8"), "203.0.113.4")
    def test_invalid_forwarded_header_falls_back_to_peer(self):
        self.assertEqual(ms.client_ip("10.1.2.3", "not-an-ip", "10.0.0.0/8"), "10.1.2.3")
    def test_authenticated_proxy_uses_valid_forwarded_ip(self):
        with patch.dict(os.environ, {"MS_PROXY_SECRET": "test-proxy-secret"}):
            self.assertEqual(ms.resolve_client_ip("192.0.2.10", "2001:db8::1", "test-proxy-secret"),
                             "2001:db8::1")
    def test_proxy_ip_requires_configured_secret(self):
        with patch.dict(os.environ):
            os.environ.pop("MS_PROXY_SECRET", None)
            self.assertEqual(ms.resolve_client_ip("192.0.2.10", "198.51.100.8", "test-proxy-secret"),
                             "192.0.2.10")
    def test_proxy_ip_requires_matching_supplied_secret(self):
        with patch.dict(os.environ, {"MS_PROXY_SECRET": "test-proxy-secret"}):
            self.assertEqual(ms.resolve_client_ip("192.0.2.10", "198.51.100.8", None), "192.0.2.10")
            self.assertEqual(ms.resolve_client_ip("192.0.2.10", "198.51.100.8", "wrong-secret"),
                             "192.0.2.10")
    def test_malformed_and_chained_proxy_ips_fall_back_to_peer(self):
        with patch.dict(os.environ, {"MS_PROXY_SECRET": "test-proxy-secret"}):
            for value in ("not-an-ip", "198.51.100.8, 203.0.113.9"):
                self.assertEqual(ms.resolve_client_ip("192.0.2.10", value, "test-proxy-secret"),
                                 "192.0.2.10")

class RateLimitPruning(unittest.TestCase):
    def setUp(self):
        self.keys = []
        patchers = (
            patch.object(ms, "_hits", defaultdict(list)),
            patch.object(ms, "_hit_order", deque()),
            patch.object(ms, "_overflow_hits", self.overflow_store()),
            patch.object(ms, "_last_hits_prune", time.monotonic()),
        )
        for patcher in patchers:
            patcher.start()
            self.addCleanup(patcher.stop)
    def tearDown(self):
        with ms._hl:
            for key in self.keys:
                ms._hits.pop(key, None)
                try: ms._hit_order.remove(key)
                except ValueError: pass
    @staticmethod
    def overflow_store():
        buckets = {family: [] for family in ms._HITS_OVERFLOW_FAMILIES}
        buckets[ms._HITS_OVERFLOW_OTHER] = []
        return buckets
    def key(self, suffix, family="prune-test"):
        key = (family, self.id(), suffix)
        self.keys.append(key)
        return key
    def seed(self, key, timestamps):
        with ms._hl:
            ms._hits[key] = list(timestamps)
            ms._hit_order.append(key)
    def make_cleanup_due(self):
        with ms._hl: ms._last_hits_prune = time.monotonic() - ms._HITS_PRUNE_INTERVAL - 1
    def test_stale_keys_are_pruned(self):
        stale = self.key("stale")
        self.seed(stale, [time.time() - ms._HITS_MAX_AGE - 1])
        self.make_cleanup_due()
        ms.limited(self.key("trigger"), 10, 60)
        with ms._hl: self.assertNotIn(stale, ms._hits)
    def test_recent_keys_remain_after_pruning(self):
        recent = self.key("recent")
        timestamp = time.time() - ms._HITS_MAX_AGE + 1
        self.seed(recent, [timestamp])
        self.make_cleanup_due()
        ms.limited(self.key("trigger"), 10, 60)
        with ms._hl: self.assertEqual(ms._hits[recent], [timestamp])
    def test_pruning_preserves_active_rate_limit_counts(self):
        active = self.key("active")
        self.seed(active, [time.time() - 10])
        self.make_cleanup_due()
        self.assertTrue(ms.limited(active, 1, 60))
        with ms._hl: self.assertEqual(len(ms._hits[active]), 2)
    def test_cleanup_runs_only_when_cadence_is_due(self):
        stale = self.key("cadence")
        self.seed(stale, [time.time() - ms._HITS_MAX_AGE - 1])
        with ms._hl: ms._last_hits_prune = time.monotonic()
        ms.limited(self.key("before"), 10, 60)
        with ms._hl: self.assertIn(stale, ms._hits)
        self.make_cleanup_due()
        ms.limited(self.key("after"), 10, 60)
        with ms._hl: self.assertNotIn(stale, ms._hits)
    def test_cleanup_examines_only_a_bounded_batch(self):
        stale = [self.key("bounded", str(i)) for i in range(5)]
        for key in stale: self.seed(key, [time.time() - ms._HITS_MAX_AGE - 1])
        self.make_cleanup_due()
        with patch.object(ms, "_HITS_PRUNE_BATCH", 2):
            ms.limited(self.key("trigger"), 10, 60)
        with ms._hl:
            self.assertTrue(all(key not in ms._hits for key in stale[:2]))
            self.assertTrue(all(key in ms._hits for key in stale[2:]))
    def test_stale_entries_are_reclaimed_across_repeated_sweeps(self):
        stale = [self.key("eventual", str(i)) for i in range(5)]
        for key in stale: self.seed(key, [time.time() - ms._HITS_MAX_AGE - 1])
        with patch.object(ms, "_HITS_PRUNE_BATCH", 2):
            for i in range(3):
                self.make_cleanup_due()
                ms.limited(self.key("sweep", str(i)), 10, 60)
        with ms._hl: self.assertTrue(all(key not in ms._hits for key in stale))
    def test_active_entries_are_never_evicted(self):
        active = self.key("active-boundary")
        original = [time.time() - ms._HITS_MAX_AGE + 1]
        self.seed(active, original)
        self.make_cleanup_due()
        with patch.object(ms, "_HITS_PRUNE_BATCH", 1):
            ms.limited(self.key("trigger"), 10, 60)
        with ms._hl: self.assertEqual(ms._hits[active], original)
    def test_global_key_cap_routes_new_keys_to_overflow(self):
        keys = [self.key("cap", str(i)) for i in range(3)]
        with patch.object(ms, "_HITS_MAX_KEYS", 2):
            for key in keys: ms.limited(key, 100, 60)
        with ms._hl:
            self.assertEqual(len(ms._hits), 2)
            self.assertEqual(set(ms._hits), set(keys[:2]))
            self.assertNotIn(keys[2], ms._hits)
            self.assertEqual(len(ms._overflow_hits[ms._HITS_OVERFLOW_OTHER]), 1)
    def test_overflow_requests_are_throttled(self):
        keys = [self.key(str(i), "login") for i in range(5)]
        with patch.object(ms, "_HITS_MAX_KEYS", 1), patch.object(ms, "_HITS_OVERFLOW_LIMIT", 2):
            self.assertFalse(ms.limited(keys[0], 5, 60))
            outcomes = [ms.limited(key, 5, 60) for key in keys[1:]]
        self.assertEqual(outcomes, [False, False, True, True])
    def test_signup_overflow_uses_3600_second_window_and_bounded_history(self):
        clock = [10_000.0]
        existing = self.key("signup-existing", "signup")
        within_window = [self.key(str(i), "signup") for i in range(3)]
        after_window = self.key("after-window", "signup")
        with patch.object(ms.time, "time", side_effect=lambda: clock[0]):
            with patch.object(ms, "_HITS_MAX_KEYS", 1), patch.object(ms, "_HITS_OVERFLOW_LIMIT", 2):
                self.assertFalse(ms.limited(existing, 5, 3600))
                outcomes = []
                for key in within_window:
                    clock[0] += 1
                    outcomes.append(ms.limited(key, 5, 3600))
                self.assertEqual(outcomes, [False, False, True])

                clock[0] += 3601
                self.assertFalse(ms.limited(after_window, 5, 3600))

                for i in range(12):
                    clock[0] += 1
                    ms.limited(self.key(f"bounded-{i}", "signup"), 5, 3600)
                with ms._hl:
                    history = ms._overflow_hits["signup"]
                    self.assertLessEqual(len(history), 3)
                    self.assertTrue(all(clock[0] - timestamp < 3600 for timestamp in history))
    def test_per_key_limits_are_unchanged_below_the_cap(self):
        first, second = self.key("first"), self.key("second")
        with patch.object(ms, "_HITS_MAX_KEYS", 2):
            self.assertEqual([ms.limited(first, 2, 60) for _ in range(3)], [False, False, True])
            self.assertFalse(ms.limited(second, 2, 60))
    def test_concurrent_limited_calls_are_safe(self):
        key = self.key("concurrent")
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda _: [ms.limited(key, 1000, 60) for _ in range(25)], range(8)))
        with ms._hl: self.assertEqual(len(ms._hits[key]), 200)
        keys = [self.key("concurrent-new", str(i)) for i in range(40)]
        with patch.object(ms, "_HITS_MAX_KEYS", 10):
            with ThreadPoolExecutor(max_workers=8) as pool:
                outcomes = list(pool.map(lambda item: ms.limited(item, 1000, 60), keys))
        with ms._hl:
            self.assertEqual(len(ms._hits), 10)
            self.assertTrue(any(outcomes))
            self.assertLessEqual(len(ms._overflow_hits[ms._HITS_OVERFLOW_OTHER]), ms._HITS_OVERFLOW_LIMIT + 1)

class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        ms.seed(n_fac=30, n_med=20, per=8, password=PW)
        with ms.conn() as c:
            c.execute("INSERT INTO users(username,pw,role,facility_id) VALUES('manager3',?, 'manager',3)", (ms.hash_pw(PW),))
        # The concurrency regression test opens eight connections together. Use a test-only
        # listener backlog larger than that burst so Windows can queue them before accept().
        class TestServer(ms.RequestTimeoutHTTPServer):
            request_queue_size = 16
        cls.srv = TestServer(("127.0.0.1", 0), ms.H); cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
    @classmethod
    def tearDownClass(cls): cls.srv.shutdown()
    def call(self, m, p, b=None, ck=None, hdr=True, extra_headers=None):
        h = {"Content-Type": "application/json"}
        if hdr: h["X-Requested-With"] = "ms"
        if ck: h["Cookie"] = ck
        if extra_headers: h.update(extra_headers)
        rq = urllib.request.Request(f"http://127.0.0.1:{self.port}{p}", method=m, headers=h, data=json.dumps(b).encode() if b is not None else None)
        try: r = urllib.request.urlopen(rq)
        except urllib.error.HTTPError as e: r = e
        raw = r.read()
        try: return r.status, json.loads(raw), r.headers
        except ValueError: return r.status, raw, r.headers
    def raw_status(self, content_length, body=b"", port=None, close_write=False, version="1.0", headers=()):
        s = socket.create_connection(("127.0.0.1", port or self.port), timeout=2)
        s.settimeout(2)
        try:
            lengths = () if content_length is None else content_length if isinstance(content_length, tuple) else (content_length,)
            request = (f"POST /api/signup HTTP/{version}\r\nHost: 127.0.0.1\r\n"
                       f"X-Requested-With: ms\r\n" +
                       "".join(f"Content-Length: {length}\r\n" for length in lengths) +
                       "".join(f"{name}: {value}\r\n" for name, value in headers) + "\r\n").encode() + body
            s.sendall(request)
            if close_write: s.shutdown(socket.SHUT_WR)
            return s.recv(1024).split(b"\r\n", 1)[0]
        finally: s.close()
    _cks = {}
    def login(self, u):
        if u in Api._cks: return Api._cks[u]
        s, _, h = self.call("POST", "/api/login", {"username": u, "password": PW}); self.assertEqual(s, 200)
        Api._cks[u] = h["Set-Cookie"].split(";")[0]; return Api._cks[u]
    def clear_demo(self, ck):
        token = ck.split("=", 1)[1]
        with ms._demo_session_lock(token):
            ms._demo_clear_state(token)
    def fill_demo_to_limit(self, ck):
        token = ck.split("=", 1)[1]
        with ms._demo_session_lock(token):
            state = ms._demo_get(token)
            state["inv"].update({f"limit-test-{i}": i for i in range(ms._DEMO_MAX_ENTRIES)})
    def make_session_sweep_due(self):
        with ms._SESSION_SWEEP_LOCK:
            ms._last_session_sweep = time.monotonic() - ms._SESSION_SWEEP_INTERVAL - 1
    def setup_scenario(self):
        with ms.conn() as c:
            c.execute("UPDATE medicines SET lead_days=10 WHERE id=1")
            c.execute("UPDATE facilities SET x=0,y=0 WHERE id=1"); c.execute("UPDATE facilities SET x=100,y=0 WHERE id=3")
            c.execute("UPDATE facilities SET x=900,y=900 WHERE id=2")
            for f, q, safety in ((1, 5, 50), (3, 5000, 50), (2, 400, 50)):
                c.execute("INSERT OR REPLACE INTO inventory(facility_id,medicine_id,qty,expiry,safety,rate) VALUES(?,?,?,?,?,10)",
                          (f, 1, q, (TODAY + timedelta(days=300)).isoformat(), safety))
            c.execute("DELETE FROM transfers")
        ms.VER[0] += 1
    def setup_transfer_capacity(self):
        self.setup_scenario()
        with ms.conn() as c:
            c.execute("UPDATE facilities SET x=0,y=0 WHERE id=1")
            c.execute("UPDATE facilities SET x=50,y=0 WHERE id=2")
            c.execute("UPDATE facilities SET x=100,y=0 WHERE id=3")
            for f, qty in ((1, 150), (2, 160), (3, 950)):
                c.execute("UPDATE inventory SET qty=?,expiry=?,safety=50,rate=10 WHERE facility_id=? AND medicine_id=1",
                          (qty, (TODAY + timedelta(days=300)).isoformat(), f))
        ms.VER[0] += 1
    def inv_id(self, f, m=1):
        with ms.conn() as c: return c.execute("SELECT id FROM inventory WHERE facility_id=? AND medicine_id=?", (f, m)).fetchone()[0]

    def test_sqlite_foreign_keys_are_enabled_on_each_connection_and_valid_writes_work(self):
        with ms.conn() as first:
            self.assertEqual(first.execute("PRAGMA foreign_keys").fetchone()[0], 1)
            with ms.conn() as second:
                self.assertEqual(second.execute("PRAGMA foreign_keys").fetchone()[0], 1)
        with ms.conn() as c:
            self.assertGreater(c.execute("SELECT COUNT(*) FROM inventory").fetchone()[0], 0)
            self.assertGreater(c.execute("SELECT COUNT(*) FROM consumption").fetchone()[0], 0)
            self.assertGreater(c.execute("SELECT COUNT(*) FROM users").fetchone()[0], 0)
            c.execute("BEGIN")
            c.execute("INSERT INTO facilities VALUES(900001,'FK test facility',0,0)")
            c.execute("INSERT INTO medicines VALUES(900001,'FK test medicine',5)")
            uid = c.execute("INSERT INTO users(username,pw,role,facility_id) VALUES('fk_test_user','pw','manager',900001)").lastrowid
            c.execute("INSERT INTO inventory(facility_id,medicine_id,qty,expiry,safety,rate) VALUES(900001,900001,10,'2030-01-01',1,1)")
            c.execute("INSERT INTO consumption VALUES(900001,900001,0,5)")
            tid = c.execute("INSERT INTO transfers(src,dst,medicine_id,qty,created_by) VALUES(900001,900001,900001,1,?)", (uid,)).lastrowid
            c.execute("UPDATE transfers SET status='executed',approved_by=? WHERE id=?", (uid, tid))
            ms.audit(c, uid, "fk_test", {})
            c.execute("ROLLBACK")

    def test_invalid_foreign_key_references_are_rejected(self):
        statements = (
            ("INSERT INTO users(username,pw,role,facility_id) VALUES('fk_bad_user','pw','researcher',-999)", ()),
            ("INSERT INTO inventory(facility_id,medicine_id,qty,expiry,safety,rate) VALUES(-999,1,1,'2030-01-01',0,1)", ()),
            ("INSERT INTO inventory(facility_id,medicine_id,qty,expiry,safety,rate) VALUES(1,-999,1,'2030-01-01',0,1)", ()),
            ("INSERT INTO consumption VALUES(-999,1,0,1)", ()),
            ("INSERT INTO consumption VALUES(1,-999,0,1)", ()),
            ("INSERT INTO transfers(src,dst,medicine_id,qty) VALUES(-999,1,1,1)", ()),
            ("INSERT INTO transfers(src,dst,medicine_id,qty) VALUES(1,-999,1,1)", ()),
            ("INSERT INTO transfers(src,dst,medicine_id,qty) VALUES(1,1,-999,1)", ()),
            ("INSERT INTO transfers(src,dst,medicine_id,qty,created_by) VALUES(1,1,1,1,-999)", ()),
            ("INSERT INTO transfers(src,dst,medicine_id,qty,approved_by) VALUES(1,1,1,1,-999)", ()),
            ("INSERT INTO audit(ts,user_id,action,detail) VALUES('2026-01-01',-999,'fk_test','{}')", ()),
        )
        with ms.conn() as c:
            self.assertEqual(c.execute("PRAGMA foreign_keys").fetchone()[0], 1)
            for statement, values in statements:
                with self.subTest(statement=statement), self.assertRaises(sqlite3.IntegrityError):
                    c.execute(statement, values)

    # ---- security ----
    def test_s17_negative_content_length_rejected(self):
        self.assertEqual(self.raw_status("-1"), b"HTTP/1.0 400 Bad Request")
    def test_s18_malformed_content_length_rejected(self):
        self.assertEqual(self.raw_status("invalid"), b"HTTP/1.0 400 Bad Request")
    def test_s18a_duplicate_content_length_rejected(self):
        self.assertEqual(self.raw_status(("1", "1")), b"HTTP/1.0 400 Bad Request")
    def test_s19_oversized_content_length_rejected_before_body_read(self):
        self.assertEqual(self.raw_status("4097"), b"HTTP/1.0 413 Request Entity Too Large")
    def test_s20_incomplete_request_body_rejected(self):
        self.assertEqual(self.raw_status("5", b"{}" , close_write=True), b"HTTP/1.0 400 Bad Request")
    def test_s21_request_body_read_timeout(self):
        srv = ms.serve(0)
        srv.request_timeout = 0.2
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        started = time.monotonic()
        try:
            status = self.raw_status("4", port=srv.server_address[1])
        finally:
            srv.shutdown()
            srv.server_close()
        self.assertEqual(status, b"HTTP/1.0 408 Request Timeout")
        self.assertLess(time.monotonic() - started, 2)
    def test_s22_transfer_encoding_rejected_for_http11_request(self):
        self.assertEqual(self.raw_status(None, version="1.1", headers=(("Transfer-Encoding", "chunked"),)),
                         b"HTTP/1.0 501 Not Implemented")
    def test_s23_expect_100_continue_rejected_without_interim_response(self):
        self.assertEqual(self.raw_status(None, version="1.1", headers=(("Expect", "100-continue"),)),
                         b"HTTP/1.0 417 Expectation Failed")
    def test_s24_unsupported_expectation_rejected(self):
        self.assertEqual(self.raw_status(None, headers=(("Expect", "something-else"),)),
                         b"HTTP/1.0 417 Expectation Failed")
    def test_s25_manager_cannot_access_global_example(self):
        self.assertEqual(self.call("GET", "/api/example", ck=self.login("manager1"))[0], 403)
    def test_s26_manager_demo_inventory_is_facility_scoped(self):
        self.setup_scenario()
        ck = self.login("manager1"); self.clear_demo(ck)
        other_id, own_id = self.inv_id(2), self.inv_id(1)
        self.assertEqual(self.call("POST", f"/api/demo/inventory/{other_id}", {"qty": 999}, ck=ck)[0], 404)
        status, state, _ = self.call("POST", f"/api/demo/inventory/{own_id}", {"qty": 7}, ck=ck)
        self.assertEqual(status, 200)
        self.assertEqual(state["inv_overrides"], {str(own_id): 7})
    def test_s27_manager_demo_transfer_requires_owned_destination(self):
        self.setup_scenario()
        ck = self.login("manager1"); self.clear_demo(ck)
        self.assertEqual(self.call("POST", "/api/demo/transfers",
                                   {"src": 3, "dst": 2, "medicine": 1, "qty": 1}, ck=ck)[0], 403)
        status, proposal, _ = self.call("POST", "/api/demo/transfers",
                                        {"src": 3, "dst": 1, "medicine": 1, "qty": 445}, ck=ck)
        self.assertEqual(status, 201)
        self.assertEqual(proposal["state"]["transfers"][0]["dst"], 1)
    def test_s28_manager_demo_approval_requires_owned_source(self):
        self.setup_scenario()
        ck = self.login("manager1"); self.clear_demo(ck)
        _, proposal, _ = self.call("POST", "/api/demo/transfers",
                                   {"src": 3, "dst": 1, "medicine": 1, "qty": 445}, ck=ck)
        self.assertEqual(self.call("POST", f"/api/demo/transfers/{proposal['id']}/approve", {}, ck=ck)[0], 403)
        state = self.call("GET", "/api/demo", ck=ck)[1]
        self.assertEqual(state["transfers"][0]["status"], "proposed")
    def test_s29_manager_demo_procurement_is_facility_scoped(self):
        ck = self.login("manager1"); self.clear_demo(ck)
        self.assertEqual(self.call("POST", "/api/demo/procurement",
                                   {"facility": 2, "medicine": 1, "status": "approved"}, ck=ck)[0], 403)
        status, state, _ = self.call("POST", "/api/demo/procurement",
                                     {"facility": 1, "medicine": 1, "status": "approved"}, ck=ck)
        self.assertEqual(status, 200)
        self.assertEqual(state["procurement"], {"1-1": "approved"})
    def test_s30_manager_demo_response_omits_out_of_scope_state(self):
        self.setup_scenario()
        ck = self.login("manager1"); tok = ck.split("=", 1)[1]
        own_id, other_id = self.inv_id(1), self.inv_id(2)
        with ms.conn() as c:
            own_qty = c.execute("SELECT qty FROM inventory WHERE id=?", (own_id,)).fetchone()[0]
        ms._DEMO[tok] = {
            "inv": {str(own_id): own_qty, str(other_id): 888},
            "transfers": [
                {"id": 1, "src": 3, "dst": 1, "src_name": "F3", "dst_name": "F1",
                 "medicine": 1, "medicine_name": "M1", "qty": 5, "status": "proposed"},
                {"id": 2, "src": 2, "dst": 3, "src_name": "F2", "dst_name": "F3",
                 "medicine": 1, "medicine_name": "M1", "qty": 99, "status": "proposed"},
            ],
            "procurement": {"1-1": "approved", "2-1": "deferred"},
            "next_id": 3,
        }
        state = self.call("GET", "/api/demo", ck=ck)[1]
        self.assertEqual(state["inv_overrides"], {str(own_id): own_qty})
        self.assertEqual([x["id"] for x in state["transfers"]], [1])
        self.assertEqual(state["procurement"], {"1-1": "approved"})
        with ms.conn() as c:
            own_count = c.execute("SELECT COUNT(*) FROM inventory WHERE facility_id=1").fetchone()[0]
            global_count = c.execute("SELECT COUNT(*) FROM inventory").fetchone()[0]
        self.assertEqual(state["summary"]["items_tracked"], own_count)
        self.assertGreater(global_count, own_count)
        scoped = ms.scope(ms.recs(), 1)
        self.assertEqual(state["summary"]["at_risk"], len(scoped["risks"]))
        self.assertEqual(state["summary"]["expiring"], len(scoped["expiring"]))
    def test_s31_researcher_can_use_session_demo_sandbox(self):
        self.setup_scenario()
        ck = self.login("researcher"); self.clear_demo(ck)
        own_id = self.inv_id(1)
        with ms.conn() as c:
            inventory_before = [tuple(x) for x in c.execute("SELECT id,qty FROM inventory ORDER BY id")]
            transfers_before = [tuple(x) for x in c.execute("SELECT id,src,dst,medicine_id,qty,status FROM transfers ORDER BY id")]
            audit_before = [tuple(x) for x in c.execute("SELECT id,ts,user_id,action,detail FROM audit ORDER BY id")]

        status, proposal, _ = self.call("POST", "/api/demo/transfers",
                                        {"src": 3, "dst": 1, "medicine": 1, "qty": 1}, ck=ck)
        self.assertEqual(status, 201)
        self.assertEqual(self.call("POST", f"/api/demo/transfers/{proposal['id']}/approve", {}, ck=ck)[0], 200)
        self.assertEqual(self.call("POST", f"/api/demo/inventory/{own_id}", {"qty": 20}, ck=ck)[0], 200)
        self.assertEqual(self.call("POST", "/api/demo/procurement",
                                   {"facility": 1, "medicine": 1, "status": "approved"}, ck=ck)[0], 200)
        state = self.call("GET", "/api/demo", ck=ck)[1]
        self.assertEqual(state["inv_overrides"][str(own_id)], 20)
        self.assertEqual(state["transfers"][0]["status"], "executed")
        self.assertEqual(state["procurement"], {"1-1": "approved"})

        self.assertEqual(self.call("PATCH", f"/api/inventory/{own_id}", {"qty": 99}, ck=ck)[0], 403)
        self.assertEqual(self.call("POST", "/api/transfers",
                                   {"src": 3, "dst": 1, "medicine": 1, "qty": 1}, ck=ck)[0], 403)
        self.assertEqual(self.call("GET", "/api/audit", ck=ck)[0], 403)
        with ms.conn() as c:
            self.assertEqual([tuple(x) for x in c.execute("SELECT id,qty FROM inventory ORDER BY id")], inventory_before)
            self.assertEqual([tuple(x) for x in c.execute("SELECT id,src,dst,medicine_id,qty,status FROM transfers ORDER BY id")], transfers_before)
            self.assertEqual([tuple(x) for x in c.execute("SELECT id,ts,user_id,action,detail FROM audit ORDER BY id")], audit_before)
        self.clear_demo(ck)
    def test_s40_researcher_demo_state_is_session_scoped(self):
        self.setup_scenario()
        ck = self.login("researcher"); self.clear_demo(ck)
        token = ck.split("=", 1)[1]
        other_ck = ms.new_session(ms.SESS[token][0]).split(";", 1)[0]
        other_token = other_ck.split("=", 1)[1]
        own_id = self.inv_id(1)
        try:
            self.assertEqual(self.call("POST", f"/api/demo/inventory/{own_id}", {"qty": 17}, ck=ck)[0], 200)
            first = self.call("GET", "/api/demo", ck=ck)[1]
            second = self.call("GET", "/api/demo", ck=other_ck)[1]
            self.assertEqual(first["inv_overrides"], {str(own_id): 17})
            self.assertFalse(second["active"])
            self.assertEqual(second["inv_overrides"], {})
            self.assertEqual(second["transfers"], [])
            self.assertEqual(second["procurement"], {})
        finally:
            self.clear_demo(ck); ms._expire_session(other_token)
    def test_s41_researcher_demo_state_has_a_per_session_bound(self):
        self.setup_scenario()
        ck = self.login("researcher"); self.clear_demo(ck)
        first_id, second_id = self.inv_id(1), self.inv_id(2)
        with patch.object(ms, "_DEMO_MAX_ENTRIES", 1):
            self.assertEqual(self.call("POST", f"/api/demo/inventory/{first_id}", {"qty": 17}, ck=ck)[0], 200)
            self.assertEqual(self.call("POST", f"/api/demo/inventory/{second_id}", {"qty": 18}, ck=ck)[0], 409)
            state = self.call("GET", "/api/demo", ck=ck)[1]
        self.assertEqual(state["inv_overrides"], {str(first_id): 17})
        self.clear_demo(ck)
    def test_s52_manager_demo_state_obeys_per_session_limit(self):
        self.setup_scenario()
        ck = self.login("manager1"); self.clear_demo(ck)
        token = ck.split("=", 1)[1]
        own_id = self.inv_id(1)
        try:
            self.fill_demo_to_limit(ck)
            status, body, _ = self.call("POST", f"/api/demo/inventory/{own_id}", {"qty": 17}, ck=ck)
            self.assertEqual(status, 409)
            self.assertEqual(body["error"], "Demo session limit reached. Reset the simulation to continue.")
            with ms._demo_session_lock(token):
                state = ms._demo_get(token)
                self.assertEqual(ms._demo_entry_count(state), ms._DEMO_MAX_ENTRIES)
                self.assertNotIn(str(own_id), state["inv"])
                self.assertNotIn(token, ms._DEMO_ENTRY_COUNTS)
        finally:
            self.clear_demo(ck)
    def test_s53_admin_demo_state_obeys_per_session_limit(self):
        self.setup_scenario()
        ck = self.login("admin"); self.clear_demo(ck)
        token = ck.split("=", 1)[1]
        any_id = self.inv_id(1)
        try:
            self.fill_demo_to_limit(ck)
            status, body, _ = self.call("POST", f"/api/demo/inventory/{any_id}", {"qty": 17}, ck=ck)
            self.assertEqual(status, 409)
            self.assertEqual(body["error"], "Demo session limit reached. Reset the simulation to continue.")
            with ms._demo_session_lock(token):
                state = ms._demo_get(token)
                self.assertEqual(ms._demo_entry_count(state), ms._DEMO_MAX_ENTRIES)
                self.assertNotIn(str(any_id), state["inv"])
                self.assertNotIn(token, ms._DEMO_ENTRY_COUNTS)
        finally:
            self.clear_demo(ck)
    def test_s45_researcher_and_visitor_demo_aggregate_limit_spans_sessions(self):
        self.setup_scenario()
        ck = self.login("researcher"); self.clear_demo(ck)
        token = ck.split("=", 1)[1]
        with ms._DEMO_META_LOCK: uid = ms.SESS[token][0]
        other_ck = ms.new_session(uid, visitor=True).split(";", 1)[0]
        other_token = other_ck.split("=", 1)[1]
        try:
            with patch.object(ms, "_DEMO_MAX_TOTAL_ENTRIES", 1):
                self.assertEqual(self.call("POST", f"/api/demo/inventory/{self.inv_id(1)}",
                                           {"qty": 17}, ck=ck)[0], 200)
                self.assertEqual(self.call("POST", f"/api/demo/inventory/{self.inv_id(2)}",
                                           {"qty": 18}, ck=other_ck)[0], 409)
                self.assertEqual(self.call("GET", "/api/demo", ck=other_ck)[1]["inv_overrides"], {})
                with ms._DEMO_META_LOCK: self.assertEqual(ms._DEMO_TOTAL_ENTRIES, 1)
        finally:
            self.clear_demo(ck); ms._expire_session(other_token)
    def test_s46_expired_session_cleanup_releases_demo_capacity_and_lock(self):
        self.setup_scenario()
        login_ck = self.login("researcher"); self.clear_demo(login_ck)
        with ms._DEMO_META_LOCK: uid = ms.SESS[login_ck.split("=", 1)[1]][0]
        ck = ms.new_session(uid).split(";", 1)[0]
        token = ck.split("=", 1)[1]
        first_id, second_id = self.inv_id(1), self.inv_id(2)
        with patch.object(ms, "_DEMO_MAX_TOTAL_ENTRIES", 1):
            self.assertEqual(self.call("POST", f"/api/demo/inventory/{first_id}", {"qty": 17}, ck=ck)[0], 200)
            with ms._DEMO_META_LOCK:
                ms.SESS[token] = (uid, time.time() - 1, False)
            replacement_ck = ms.new_session(uid).split(";", 1)[0]
            with ms._DEMO_META_LOCK:
                self.assertEqual(ms._DEMO_TOTAL_ENTRIES, 0)
                self.assertNotIn(token, ms._DEMO_ENTRY_COUNTS)
                self.assertNotIn(token, ms._DEMO_SESSION_LOCKS)
            self.assertEqual(self.call("POST", f"/api/demo/inventory/{second_id}",
                                       {"qty": 18}, ck=replacement_ck)[0], 200)
            self.clear_demo(replacement_ck)
    def test_s50_opportunistic_sweep_reclaims_expired_capacity_without_new_session(self):
        self.setup_scenario()
        active_ck = self.login("researcher"); self.clear_demo(active_ck)
        active_token = active_ck.split("=", 1)[1]
        with ms._DEMO_META_LOCK: uid = ms.SESS[active_token][0]
        expired_ck = ms.new_session(uid).split(";", 1)[0]
        expired_token = expired_ck.split("=", 1)[1]
        replacement_ck = ms.new_session(uid).split(";", 1)[0]
        replacement_token = replacement_ck.split("=", 1)[1]
        active_id, expired_id, replacement_id = (self.inv_id(f) for f in (1, 2, 3))
        try:
            with patch.object(ms, "_DEMO_MAX_TOTAL_ENTRIES", 2):
                self.assertEqual(self.call("POST", f"/api/demo/inventory/{active_id}",
                                           {"qty": 11}, ck=active_ck)[0], 200)
                self.assertEqual(self.call("POST", f"/api/demo/inventory/{expired_id}",
                                           {"qty": 22}, ck=expired_ck)[0], 200)
                with ms._DEMO_META_LOCK:
                    ms.SESS[expired_token] = (uid, time.time() - 1, False)
                self.make_session_sweep_due()
                self.assertEqual(self.call("POST", f"/api/demo/inventory/{replacement_id}",
                                           {"qty": 33}, ck=replacement_ck)[0], 200)
                with ms._DEMO_META_LOCK:
                    self.assertIn(active_token, ms.SESS)
                    self.assertIn(replacement_token, ms.SESS)
                    self.assertNotIn(expired_token, ms.SESS)
                    self.assertNotIn(expired_token, ms._DEMO)
                    self.assertNotIn(expired_token, ms._DEMO_ENTRY_COUNTS)
                    self.assertNotIn(expired_token, ms._DEMO_SESSION_LOCKS)
                    self.assertEqual(ms._DEMO_TOTAL_ENTRIES, 2)
                self.assertEqual(self.call("GET", "/api/demo", ck=active_ck)[1]["inv_overrides"],
                                 {str(active_id): 11})
                self.assertEqual(self.call("GET", "/api/demo", ck=replacement_ck)[1]["inv_overrides"],
                                 {str(replacement_id): 33})
        finally:
            self.clear_demo(active_ck)
            ms._expire_session(expired_token)
            ms._expire_session(replacement_token)
    def test_s51_concurrent_requests_sweep_expired_sessions_safely(self):
        active_ck = self.login("researcher")
        active_token = active_ck.split("=", 1)[1]
        with ms._DEMO_META_LOCK:
            uid = ms.SESS[active_token][0]
            baseline_total = ms._DEMO_TOTAL_ENTRIES
        expired_tokens = []
        try:
            for index in range(4):
                token = ms.new_session(uid).split(";", 1)[0].split("=", 1)[1]
                expired_tokens.append(token)
                with ms._demo_session_lock(token):
                    state = ms._demo_get(token)
                    ms._demo_mutate(token, state, "researcher", 1,
                                    lambda i=index: state["inv"].__setitem__(str(i), i))
            with ms._DEMO_META_LOCK:
                for token in expired_tokens:
                    ms.SESS[token] = (uid, time.time() - 1, False)
            self.make_session_sweep_due()
            barrier = threading.Barrier(8)
            def trigger_sweep(_):
                barrier.wait()
                return self.call("GET", "/api/me", ck=active_ck)[0]
            with ThreadPoolExecutor(max_workers=8) as pool:
                statuses = list(pool.map(trigger_sweep, range(8)))
            self.assertEqual(statuses, [200] * 8)
            with ms._DEMO_META_LOCK:
                self.assertIn(active_token, ms.SESS)
                self.assertEqual(ms._DEMO_TOTAL_ENTRIES, baseline_total)
                for token in expired_tokens:
                    self.assertNotIn(token, ms.SESS)
                    self.assertNotIn(token, ms._DEMO)
                    self.assertNotIn(token, ms._DEMO_ENTRY_COUNTS)
                    self.assertNotIn(token, ms._DEMO_SESSION_LOCKS)
        finally:
            for token in expired_tokens:
                ms._expire_session(token)
    def test_s47_concurrent_demo_mutations_respect_both_capacity_limits(self):
        ck = self.login("researcher"); self.clear_demo(ck)
        token = ck.split("=", 1)[1]
        with ms._DEMO_META_LOCK: uid = ms.SESS[token][0]
        other_ck = ms.new_session(uid).split(";", 1)[0]
        other_token = other_ck.split("=", 1)[1]

        def mutate(session_token, key, barrier):
            barrier.wait()
            try:
                with ms._demo_session_lock(session_token):
                    state = ms._demo_get(session_token)
                    ms._demo_mutate(session_token, state, "researcher", 1,
                                    lambda: state["inv"].__setitem__(key, 1))
                return 200
            except ms.HttpErr as error:
                return error.code

        try:
            with patch.object(ms, "_DEMO_MAX_ENTRIES", 1), patch.object(ms, "_DEMO_MAX_TOTAL_ENTRIES", 1):
                barrier = threading.Barrier(2)
                with ThreadPoolExecutor(max_workers=2) as pool:
                    results = list(pool.map(lambda item: mutate(item[0], item[1], barrier),
                                            ((token, "per-session-a"), (other_token, "per-session-b"))))
                self.assertCountEqual(results, [200, 409])
                with ms._DEMO_META_LOCK: self.assertEqual(ms._DEMO_TOTAL_ENTRIES, 1)

            self.clear_demo(ck)
            self.clear_demo(other_ck)
            with patch.object(ms, "_DEMO_MAX_ENTRIES", 1), patch.object(ms, "_DEMO_MAX_TOTAL_ENTRIES", 10):
                barrier = threading.Barrier(2)
                with ThreadPoolExecutor(max_workers=2) as pool:
                    results = list(pool.map(lambda key: mutate(token, key, barrier),
                                            ("per-session-a", "per-session-b")))
                self.assertCountEqual(results, [200, 409])
                with ms._DEMO_META_LOCK: self.assertEqual(ms._DEMO_TOTAL_ENTRIES, 1)
        finally:
            self.clear_demo(ck); ms._expire_session(other_token)
    def test_s48_concurrent_demo_transfer_proposals_get_unique_ids(self):
        self.setup_transfer_capacity()
        ck = self.login("researcher"); self.clear_demo(ck)
        barrier = threading.Barrier(2)
        proposals = ((3, 1, 1, 1), (3, 2, 1, 1))
        def propose(values):
            barrier.wait()
            return self.call("POST", "/api/demo/transfers",
                             dict(zip(("src", "dst", "medicine", "qty"), values)), ck=ck)
        try:
            with ThreadPoolExecutor(max_workers=2) as pool:
                responses = list(pool.map(propose, proposals))
            self.assertEqual([status for status, _, _ in responses], [201, 201])
            self.assertEqual(len({body["id"] for _, body, _ in responses}), 2)
        finally:
            self.clear_demo(ck)
    def test_s49_concurrent_demo_approval_applies_transfer_once(self):
        self.setup_scenario()
        ck = self.login("researcher"); self.clear_demo(ck)
        source_id, destination_id = self.inv_id(3), self.inv_id(1)
        with ms.conn() as c:
            inventory_before = [tuple(x) for x in c.execute("SELECT id,qty FROM inventory ORDER BY id")]
            transfers_before = [tuple(x) for x in c.execute("SELECT id,src,dst,medicine_id,qty,status FROM transfers ORDER BY id")]
            audit_before = [tuple(x) for x in c.execute("SELECT id,ts,user_id,action,detail FROM audit ORDER BY id")]
            source_qty = c.execute("SELECT qty FROM inventory WHERE id=?", (source_id,)).fetchone()[0]
            destination_qty = c.execute("SELECT qty FROM inventory WHERE id=?", (destination_id,)).fetchone()[0]
        status, proposal, _ = self.call("POST", "/api/demo/transfers",
                                        {"src": 3, "dst": 1, "medicine": 1, "qty": 1}, ck=ck)
        self.assertEqual(status, 201)
        barrier = threading.Barrier(2)
        def approve():
            barrier.wait()
            return self.call("POST", f"/api/demo/transfers/{proposal['id']}/approve", {}, ck=ck)[0]
        try:
            with ThreadPoolExecutor(max_workers=2) as pool:
                statuses = list(pool.map(lambda _: approve(), range(2)))
            self.assertCountEqual(statuses, [200, 409])
            state = self.call("GET", "/api/demo", ck=ck)[1]
            self.assertEqual(state["inv_overrides"][str(source_id)], source_qty - 1)
            self.assertEqual(state["inv_overrides"][str(destination_id)], destination_qty + 1)
            self.assertEqual(state["transfers"][0]["status"], "executed")
            with ms.conn() as c:
                self.assertEqual([tuple(x) for x in c.execute("SELECT id,qty FROM inventory ORDER BY id")], inventory_before)
                self.assertEqual([tuple(x) for x in c.execute("SELECT id,src,dst,medicine_id,qty,status FROM transfers ORDER BY id")], transfers_before)
                self.assertEqual([tuple(x) for x in c.execute("SELECT id,ts,user_id,action,detail FROM audit ORDER BY id")], audit_before)
        finally:
            self.clear_demo(ck)
    def test_s42_anonymous_visitor_can_use_demo_sandbox(self):
        self.setup_scenario()
        own_id = self.inv_id(1)
        with patch.object(ms, "ACCESS", "readonly"):
            status, body, headers = self.call("GET", "/api/session")
            self.assertEqual((status, body["role"], body["visitor"]), (200, "researcher", True))
            ck = headers["Set-Cookie"].split(";", 1)[0]
            self.assertEqual(self.call("POST", f"/api/demo/inventory/{own_id}", {"qty": 17}, ck=ck)[0], 200)
            state = self.call("GET", "/api/demo", ck=ck)[1]
        self.assertEqual(state["inv_overrides"], {str(own_id): 17})
        self.clear_demo(ck)
    def test_s43_unexpected_errors_are_logged_without_leaking_to_client(self):
        ck = self.login("admin")
        token = ck.split("=", 1)[1]
        with self.assertLogs(level="ERROR") as logged:
            with patch.object(ms.H, "dispatch", side_effect=RuntimeError("internal failure")):
                status, body, _ = self.call("GET", "/api/me", ck=ck)
        self.assertEqual(status, 500)
        self.assertEqual(body, {"error": "Something went wrong. Please try again."})
        trace = "\n".join(logged.output)
        self.assertIn("Traceback (most recent call last)", trace)
        self.assertIn("RuntimeError: internal failure", trace)
        self.assertNotIn(token, trace)
    def test_s44_session_cleanup_uses_a_stable_snapshot(self):
        now = time.time()
        class ConcurrentSessions(dict):
            def items(self):
                current = dict.items(self)
                def iter_items():
                    for index, item in enumerate(current):
                        yield item
                        if index == 0: self["concurrent"] = (2, now + 3600, False)
                return iter_items()
            def copy(self):
                snapshot = dict.copy(self)
                self["concurrent"] = (2, now + 3600, False)
                return snapshot
        sessions = ConcurrentSessions({
            "expired-1": (1, now - 1, False),
            "expired-2": (1, now - 1, False),
        })
        with patch.object(ms, "SESS", sessions), patch.object(ms, "_DEMO", {}):
            cookie = ms.new_session(3)
        self.assertNotIn("expired-1", sessions)
        self.assertNotIn("expired-2", sessions)
        self.assertIn("concurrent", sessions)
        self.assertIn(cookie.split(";", 1)[0].split("=", 1)[1], sessions)
    def test_s32_admin_retains_global_demo_access(self):
        self.setup_scenario()
        ck = self.login("admin"); self.clear_demo(ck)
        other_id = self.inv_id(2)
        self.assertEqual(self.call("POST", f"/api/demo/inventory/{other_id}", {"qty": 777}, ck=ck)[0], 200)
        self.assertEqual(self.call("POST", "/api/demo/procurement",
                                   {"facility": 2, "medicine": 1, "status": "approved"}, ck=ck)[0], 200)
        status, proposal, _ = self.call("POST", "/api/demo/transfers",
                                        {"src": 3, "dst": 1, "medicine": 1, "qty": 445}, ck=ck)
        self.assertEqual(status, 201)
        self.assertEqual(self.call("POST", f"/api/demo/transfers/{proposal['id']}/approve", {}, ck=ck)[0], 200)
        state = self.call("GET", "/api/demo", ck=ck)[1]
        self.assertEqual(state["inv_overrides"][str(other_id)], 777)
        self.assertEqual(state["procurement"]["2-1"], "approved")
    def test_s33_rate_limiter_uses_authenticated_proxy_ip(self):
        ck = self.login("admin")
        observed = []
        def capture_limit(key, limit, window):
            if key[0] == "api": observed.append(key[1])
            return False
        with patch.dict(os.environ, {"MS_PROXY_SECRET": "test-proxy-secret"}):
            with patch.object(ms, "limited", side_effect=capture_limit):
                status, _, _ = self.call("GET", "/api/me", ck=ck, extra_headers={
                    "X-MS-Client-IP": "198.51.100.44", "X-MS-Proxy-Secret": "test-proxy-secret",
                })
        self.assertEqual(status, 200)
        self.assertEqual(observed, ["198.51.100.44"])
    def test_s34_custom_client_ip_header_cannot_spoof_without_secret(self):
        ck = self.login("admin")
        observed = []
        def capture_limit(key, limit, window):
            if key[0] == "api": observed.append(key[1])
            return False
        with patch.dict(os.environ):
            os.environ.pop("MS_PROXY_SECRET", None)
            with patch.object(ms, "limited", side_effect=capture_limit):
                status, _, _ = self.call("GET", "/api/me", ck=ck, extra_headers={
                    "X-MS-Client-IP": "198.51.100.44", "X-Forwarded-For": "203.0.113.77",
                })
        self.assertEqual(status, 200)
        self.assertEqual(observed, ["127.0.0.1"])
    def test_s35_readonly_rejects_admin_login(self):
        with patch.object(ms, "ACCESS", "readonly"), patch.object(ms, "limited", return_value=False):
            status, _, _ = self.call("POST", "/api/login", {"username": "admin", "password": PW})
        self.assertEqual(status, 401)
    def test_s36_readonly_rejects_manager_login(self):
        with patch.object(ms, "ACCESS", "readonly"), patch.object(ms, "limited", return_value=False):
            status, _, _ = self.call("POST", "/api/login", {"username": "manager1", "password": PW})
        self.assertEqual(status, 401)
    def test_s37_readonly_anonymous_session_remains_available(self):
        with patch.object(ms, "ACCESS", "readonly"):
            status, body, headers = self.call("GET", "/api/session")
        self.assertEqual((status, body["role"], body["visitor"]), (200, "researcher", True))
        self.assertIn("Set-Cookie", headers)
    def test_s38_signin_mode_allows_admin_login(self):
        with patch.object(ms, "ACCESS", "signin"), patch.object(ms, "limited", return_value=False):
            status, body, _ = self.call("POST", "/api/login", {"username": "admin", "password": PW})
        self.assertEqual((status, body["role"]), (200, "admin"))
    def test_s01_unauthenticated(self):
        for m, p in (("GET", "/api/recommendations"), ("GET", "/api/inventory"), ("PATCH", "/api/inventory/1"), ("POST", "/api/transfers/1/approve"), ("GET", "/api/audit")):
            self.assertEqual(self.call(m, p, {"qty": 1} if m != "GET" else None)[0], 401, p)
    def test_s02_cross_facility(self):
        ck = self.login("manager1"); self.setup_scenario()
        self.assertEqual(self.call("GET", "/api/inventory?facility_id=2", ck=ck)[0], 403)
        self.assertEqual(self.call("PATCH", f"/api/inventory/{self.inv_id(2)}", {"qty": 1}, ck=ck)[0], 404)
        items = self.call("GET", "/api/inventory", ck=ck)[1]["items"]
        self.assertTrue(items and all(i["facility_id"] == 1 for i in items))
        with ms.conn() as c: self.assertEqual(c.execute("SELECT qty FROM inventory WHERE id=?", (self.inv_id(2),)).fetchone()[0], 400)
    def test_s03_researcher_read_only(self):
        ck = self.login("researcher")
        self.assertEqual(self.call("GET", "/api/inventory", ck=ck)[0], 200)
        self.assertEqual(self.call("PATCH", f"/api/inventory/{self.inv_id(2)}", {"qty": 1}, ck=ck)[0], 403)
        self.assertEqual(self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 1}, ck=ck)[0], 403)
    def test_s04_invalid_quantities(self):
        ck = self.login("admin"); i = self.inv_id(2)
        for bad in (-1, 1.5, "5", None, True, 10**9, [1]):
            self.assertEqual(self.call("PATCH", f"/api/inventory/{i}", {"qty": bad}, ck=ck)[0], 422, bad)
    def test_s05_sql_injection(self):
        ck = self.login("admin")
        s, body, _ = self.call("GET", "/api/inventory?q=" + urllib.request.quote("' OR 1=1; DROP TABLE inventory;--"), ck=ck)
        self.assertEqual((s, body["items"]), (200, []))
        self.assertEqual(self.call("POST", "/api/login", {"username": "admin' --", "password": "x"})[0], 401)
        self.assertEqual(self.call("GET", "/api/inventory?page=1;DROP", ck=ck)[0], 422)
        with ms.conn() as c: self.assertGreater(c.execute("SELECT COUNT(*) FROM inventory").fetchone()[0], 0)
    def test_s06_secrets_not_exposed(self):
        ck = self.login("admin")
        for p in ("/.env", "/medsupply.py", "/medsupply.db"): self.assertEqual(self.call("GET", p)[0], 404, p)
        self.assertIn(self.call("GET", "/api/../medsupply.py")[0], (401, 404))
        txt = json.dumps([self.call("GET", "/api/me", ck=ck)[1], self.call("GET", "/api/audit", ck=ck)[1]]) + ms.INDEX.decode()
        self.assertNotIn(PW, txt); self.assertNotIn("scrypt", txt)
        self.assertNotIn("$", json.dumps(self.call("GET", "/api/me", ck=ck)[1]))
        with ms.conn() as c: self.assertTrue(all(PW not in u[0] for u in c.execute("SELECT pw FROM users")))
    def test_s07_invalid_ai_transfer(self):
        ck = self.login("admin"); self.setup_scenario()
        for b in ({"src": 3, "dst": 1, "medicine": 1, "qty": 99999}, {"src": 2, "dst": 1, "medicine": 1, "qty": 1}, {"src": 3, "dst": 1, "medicine": 1, "qty": -5},
                  {"src": 3, "dst": 1, "medicine": 1, "qty": 0}, {"src": 999, "dst": 1, "medicine": 1, "qty": 5}):
            self.assertEqual(self.call("POST", "/api/transfers", b, ck=ck)[0], 422, b)
        with ms.conn() as c: self.assertEqual(c.execute("SELECT COUNT(*) FROM transfers").fetchone()[0], 0)
    def test_s08_transfer_needs_authorised_human(self):
        adm = self.login("admin"); self.setup_scenario()
        s, b, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 445}, ck=adm); self.assertEqual(s, 201)
        tid = b["id"]; src_before = None
        with ms.conn() as c: src_before = c.execute("SELECT qty FROM inventory WHERE id=?", (self.inv_id(3),)).fetchone()[0]
        self.assertEqual(self.call("POST", f"/api/transfers/{tid}/approve", ck=None)[0], 401)
        for who in ("researcher", "manager1", "manager2"):   # researcher, destination manager, unrelated manager
            self.assertEqual(self.call("POST", f"/api/transfers/{tid}/approve", {}, ck=self.login(who))[0], 403, who)
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT status FROM transfers WHERE id=?", (tid,)).fetchone()[0], "proposed")
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE id=?", (self.inv_id(3),)).fetchone()[0], src_before)
            approvals_before = c.execute("SELECT COUNT(*) FROM audit WHERE action='transfer_approved'").fetchone()[0]
        self.assertEqual(self.call("POST", f"/api/transfers/{tid}/approve", {}, ck=self.login("manager3"))[0], 200)   # supplying facility manager
        self.assertEqual(self.call("POST", f"/api/transfers/{tid}/approve", {}, ck=adm)[0], 409)                      # duplicate request
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE id=?", (self.inv_id(3),)).fetchone()[0], src_before - 445)
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE id=?", (self.inv_id(1),)).fetchone()[0], 450)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM audit WHERE action='transfer_approved'").fetchone()[0], approvals_before + 1)
    def test_transfer_list_keeps_response_contract_and_manager_scope(self):
        admin = self.login("admin"); self.setup_scenario()
        status, proposal, _ = self.call("POST", "/api/transfers",
                                        {"src": 3, "dst": 1, "medicine": 1, "qty": 445}, ck=admin)
        self.assertEqual(status, 201)

        status, rows, _ = self.call("GET", "/api/transfers", ck=admin)
        self.assertEqual(status, 200)
        self.assertEqual(set(rows[0]), {"id", "src", "dst", "src_name", "dst_name", "medicine_name", "qty", "status"})
        self.assertEqual((rows[0]["id"], rows[0]["status"], rows[0]["qty"]), (proposal["id"], "proposed", 445))
        manager_rows = self.call("GET", "/api/transfers", ck=self.login("manager1"))[1]
        unrelated_rows = self.call("GET", "/api/transfers", ck=self.login("manager2"))[1]
        self.assertEqual([row["id"] for row in manager_rows], [proposal["id"]])
        self.assertEqual(unrelated_rows, [])
    def test_proposed_transfers_share_source_surplus_budget(self):
        ck = self.login("admin"); self.setup_transfer_capacity()
        first, first_body, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 300}, ck=ck)
        self.assertEqual(first, 201)
        # The initial 500-unit surplus has 200 units left after the first proposal.
        self.assertEqual(self.call("POST", "/api/transfers", {"src": 3, "dst": 2, "medicine": 1, "qty": 201}, ck=ck)[0], 422)
        second, second_body, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 2, "medicine": 1, "qty": 200}, ck=ck)
        self.assertEqual(second, 201)
        self.assertNotEqual(first_body["id"], second_body["id"])
        with ms.conn() as c:
            total = c.execute("SELECT SUM(qty) FROM transfers WHERE src=3 AND medicine_id=1 AND status='proposed'").fetchone()[0]
        self.assertEqual(total, 500)
        self.assertEqual(self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 1}, ck=ck)[0], 422)
    def test_concurrent_proposals_cannot_reuse_source_surplus(self):
        ck = self.login("admin"); self.setup_transfer_capacity()
        gate = threading.Barrier(3)
        statuses = []
        def propose(dst):
            gate.wait()
            statuses.append(self.call("POST", "/api/transfers", {"src": 3, "dst": dst, "medicine": 1, "qty": 300}, ck=ck)[0])
        workers = [threading.Thread(target=propose, args=(dst,)) for dst in (1, 2)]
        for worker in workers: worker.start()
        gate.wait()
        for worker in workers: worker.join()
        self.assertCountEqual(statuses, [201, 422])
        with ms.conn() as c:
            total = c.execute("SELECT COALESCE(SUM(qty),0) FROM transfers WHERE src=3 AND medicine_id=1 AND status='proposed'").fetchone()[0]
        self.assertLessEqual(total, 500)
    def test_approval_rejects_cumulative_outgoing_below_target(self):
        ck = self.login("admin"); self.setup_transfer_capacity()
        _, first, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 300}, ck=ck)
        _, second, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 2, "medicine": 1, "qty": 200}, ck=ck)
        self.assertIsNotNone(first.get("id")); self.assertIsNotNone(second.get("id"))
        # Inventory changed after proposal: source can cover safety stock but not target plus all commitments.
        self.assertEqual(self.call("PATCH", f"/api/inventory/{self.inv_id(3)}", {"qty": 900}, ck=ck)[0], 200)
        with ms.conn() as c:
            approvals_before = c.execute("SELECT COUNT(*) FROM audit WHERE action='transfer_approved'").fetchone()[0]
        status, body, _ = self.call("POST", f"/api/transfers/{first['id']}/approve", {}, ck=ck)
        self.assertEqual(status, 422)
        self.assertIn("target stock", body["error"])
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE facility_id=3 AND medicine_id=1").fetchone()[0], 900)
            self.assertEqual(c.execute("SELECT status FROM transfers WHERE id=?", (first["id"],)).fetchone()[0], "proposed")
            self.assertEqual(c.execute("SELECT COUNT(*) FROM audit WHERE action='transfer_approved'").fetchone()[0], approvals_before)
    def test_approval_rejects_when_source_expiry_margin_fails(self):
        ck = self.login("admin"); self.setup_scenario()
        _, proposal, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 300}, ck=ck)
        with ms.conn() as c:
            c.execute("UPDATE inventory SET expiry=? WHERE facility_id=3 AND medicine_id=1",
                      ((TODAY + timedelta(days=15)).isoformat(),))
        ms.VER[0] += 1
        self.assertEqual(self.call("POST", f"/api/transfers/{proposal['id']}/approve", {}, ck=ck)[0], 422)
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT status FROM transfers WHERE id=?", (proposal["id"],)).fetchone()[0], "proposed")
    def test_approval_rejects_quantity_unusable_before_expiry(self):
        ck = self.login("admin"); self.setup_scenario()
        _, proposal, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 300}, ck=ck)
        with ms.conn() as c:
            c.execute("UPDATE inventory SET expiry=? WHERE facility_id=3 AND medicine_id=1",
                      ((TODAY + timedelta(days=20)).isoformat(),))
        ms.VER[0] += 1
        self.assertEqual(self.call("POST", f"/api/transfers/{proposal['id']}/approve", {}, ck=ck)[0], 422)
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT status FROM transfers WHERE id=?", (proposal["id"],)).fetchone()[0], "proposed")
    def test_approval_rejects_when_destination_need_disappears(self):
        ck = self.login("admin"); self.setup_scenario()
        _, proposal, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 300}, ck=ck)
        with ms.conn() as c:
            c.execute("UPDATE inventory SET qty=500 WHERE facility_id=1 AND medicine_id=1")
        ms.VER[0] += 1
        self.assertEqual(self.call("POST", f"/api/transfers/{proposal['id']}/approve", {}, ck=ck)[0], 422)
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT status FROM transfers WHERE id=?", (proposal["id"],)).fetchone()[0], "proposed")
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE facility_id=1 AND medicine_id=1").fetchone()[0], 500)
    def test_approval_accepts_valid_partial_proposal(self):
        ck = self.login("admin"); self.setup_scenario()
        _, proposal, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 300}, ck=ck)
        with ms.conn() as c:
            approvals_before = c.execute("SELECT COUNT(*) FROM audit WHERE action='transfer_approved'").fetchone()[0]
        self.assertEqual(self.call("POST", f"/api/transfers/{proposal['id']}/approve", {}, ck=ck)[0], 200)
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE facility_id=3 AND medicine_id=1").fetchone()[0], 4700)
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE facility_id=1 AND medicine_id=1").fetchone()[0], 305)
            self.assertEqual(c.execute("SELECT status FROM transfers WHERE id=?", (proposal["id"],)).fetchone()[0], "executed")
            self.assertEqual(c.execute("SELECT COUNT(*) FROM audit WHERE action='transfer_approved'").fetchone()[0], approvals_before + 1)
    def test_approval_revalidates_against_other_pending_incoming_transfers(self):
        ck = self.login("admin"); self.setup_scenario()
        _, proposal, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 400}, ck=ck)
        with ms.conn() as c:
            c.execute("UPDATE inventory SET qty=600 WHERE facility_id=2 AND medicine_id=1")
            user_id = c.execute("SELECT id FROM users WHERE username='admin'").fetchone()[0]
            c.execute("INSERT INTO transfers(src,dst,medicine_id,qty,status,created_by) VALUES(2,1,1,100,'proposed',?)",
                      (user_id,))
        ms.VER[0] += 1
        self.assertEqual(self.call("POST", f"/api/transfers/{proposal['id']}/approve", {}, ck=ck)[0], 422)
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT status FROM transfers WHERE id=?", (proposal["id"],)).fetchone()[0], "proposed")
    def test_two_pending_transfers_from_source_can_both_be_approved(self):
        ck = self.login("admin"); self.setup_transfer_capacity()
        status1, first, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 1, "medicine": 1, "qty": 300}, ck=ck)
        status2, second, _ = self.call("POST", "/api/transfers", {"src": 3, "dst": 2, "medicine": 1, "qty": 200}, ck=ck)
        self.assertEqual((status1, status2), (201, 201))

        self.assertEqual(self.call("POST", f"/api/transfers/{first['id']}/approve", {}, ck=ck)[0], 200)
        self.assertEqual(self.call("POST", f"/api/transfers/{second['id']}/approve", {}, ck=ck)[0], 200)

        with ms.conn() as c:
            statuses = c.execute("SELECT id,status FROM transfers WHERE id IN (?,?) ORDER BY id", (first["id"], second["id"])).fetchall()
            source = c.execute("SELECT qty,rate,safety FROM inventory WHERE facility_id=3 AND medicine_id=1").fetchone()
        self.assertEqual([status for _, status in statuses], ["executed", "executed"])
        self.assertEqual(source[0], 950 - 300 - 200)
        target = source[1] * (10 + ms.TARGET_DAYS) + source[2]
        self.assertGreaterEqual(source[0], target)
    def test_s09_audit_immutable(self):
        ck = self.login("admin")
        for m in ("PATCH", "PUT", "DELETE", "POST"): self.assertEqual(self.call(m, "/api/audit", {"x": 1}, ck=ck)[0], 405, m)
        self.assertEqual(self.call("GET", "/api/audit", ck=self.login("researcher"))[0], 403)
        with ms.conn() as c:
            for sql in ("UPDATE audit SET action='x'", "DELETE FROM audit"):
                with self.assertRaises(sqlite3.DatabaseError): c.execute(sql)
    def test_s10_audit_has_no_credentials(self):
        ck = self.login("admin"); self.call("POST", "/api/login", {"username": "admin", "password": "wrong-secret-xyz"})
        self.assertNotIn("wrong-secret-xyz", json.dumps(self.call("GET", "/api/audit", ck=ck)[1]))
        self.assertNotIn(ck.split("=")[1], json.dumps(self.call("GET", "/api/audit", ck=ck)[1]))
    def test_s11_csrf_header_and_headers(self):
        ck = self.login("admin")
        self.assertEqual(self.call("PATCH", f"/api/inventory/{self.inv_id(2)}", {"qty": 1}, ck=ck, hdr=False)[0], 403)
        h = self.call("GET", "/api/me", ck=ck)[2]
        self.assertIn("frame-ancestors 'none'", h["Content-Security-Policy"]); self.assertEqual(h["X-Content-Type-Options"], "nosniff")
        self.assertNotIn("Access-Control-Allow-Origin", h)
    def test_s12_generic_errors(self):
        ck = self.login("admin"); b = self.call("PATCH", "/api/inventory/abc", {"qty": 1}, ck=ck)
        self.assertEqual(b[0], 404); self.assertNotIn("Traceback", json.dumps(b[1]))
        self.assertEqual(self.call("PATCH", "/api/inventory/99999999", {"qty": 1}, ck=ck)[0], 404)   # missing record
    def test_inventory_update_and_audit_roll_back_together(self):
        ck = self.login("admin"); self.setup_scenario(); inventory_id = self.inv_id(1)
        with ms.conn() as c:
            before_qty = c.execute("SELECT qty FROM inventory WHERE id=?", (inventory_id,)).fetchone()[0]
            before_events = c.execute("SELECT COUNT(*) FROM audit WHERE action='inventory_update'").fetchone()[0]
        with patch.object(ms, "audit", side_effect=sqlite3.IntegrityError("injected audit failure")):
            with self.assertLogs(level="ERROR"):
                status, body, _ = self.call("PATCH", f"/api/inventory/{inventory_id}", {"qty": before_qty + 1}, ck=ck)
        self.assertEqual(status, 500)
        self.assertEqual(body, {"error": "Something went wrong. Please try again."})
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE id=?", (inventory_id,)).fetchone()[0], before_qty)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM audit WHERE action='inventory_update'").fetchone()[0], before_events)
    def test_s13_public_session_is_read_only(self):
        s, b, h = self.call("GET", "/api/session")
        self.assertEqual((s, b["role"]), (200, "admin"))   # open mode: every visitor is an administrator
        ms.ACCESS = "readonly"
        try: s, b, h = self.call("GET", "/api/session")
        finally: ms.ACCESS = "open"
        self.assertEqual((s, b["role"]), (200, "researcher")); ck = h["Set-Cookie"].split(";")[0]
        self.assertIn("HttpOnly", h["Set-Cookie"]); self.assertEqual(self.call("GET", "/api/inventory", ck=ck)[0], 200)
        self.assertEqual(self.call("PATCH", f"/api/inventory/{self.inv_id(2)}", {"qty": 1}, ck=ck)[0], 403)
        self.assertEqual(self.call("POST", "/api/transfers/1/approve", {}, ck=ck)[0], 403)
        self.assertEqual(self.call("GET", "/api/audit", ck=ck)[0], 403)
        ms.ACCESS = "signin"
        try: self.assertEqual(self.call("GET", "/api/session")[0], 401)
        finally: ms.ACCESS = "open"
    def test_i03_page_loads_script_without_inline_js(self):   # inline scripts are blocked by the CSP and gave a blank page
        s, b, h = self.call("GET", "/static/js/main.js"); self.assertEqual(s, 200); self.assertIn("javascript", h["Content-Type"])
        self.assertIn(b'/static/js/main.js', ms.INDEX); self.assertNotIn(b"<script>", ms.INDEX)
        self.assertNotIn("script-src", h["Content-Security-Policy"].replace("default-src 'self'", ""))
    def test_s14_static_path_traversal(self):
        for p in ("/static/../medsupply.py", "/static/%2e%2e/medsupply.py", "/static/js/../../medsupply.db", "/static/nope.js"): self.assertEqual(self.call("GET", p)[0], 404, p)
    def test_s15_signup_creates_read_only_account(self):
        s, b, h = self.call("POST", "/api/signup", {"username": "new_user", "password": "a-long-password"}); self.assertEqual((s, b["role"]), (201, "researcher"))
        ck = h["Set-Cookie"].split(";")[0]; self.assertEqual(self.call("PATCH", f"/api/inventory/{self.inv_id(2)}", {"qty": 1}, ck=ck)[0], 403)
        self.assertEqual(self.call("POST", "/api/signup", {"username": "new_user", "password": "a-long-password"})[0], 409)
        self.assertEqual(self.call("POST", "/api/signup", {"username": "Bad Name", "password": "a-long-password"})[0], 422)
        self.assertEqual(self.call("POST", "/api/signup", {"username": "ok_name", "password": "short"})[0], 422)
        self.assertEqual(self.call("POST", "/api/signup", {"username": "x", "password": "a-long-password", "role": "admin"})[0], 422)
    def test_s16_forecast_and_map_scoping(self):
        mgr = self.login("manager1"); self.setup_scenario()
        self.assertEqual(self.call("GET", "/api/forecast?facility=2&medicine=1", ck=mgr)[0], 403)
        f = self.call("GET", "/api/forecast?facility=1&medicine=1", ck=mgr)[1]; self.assertEqual(len(f["projected"]), 31); self.assertEqual(f["qty"], 5)
        ids = {x["id"] for x in self.call("GET", "/api/map", ck=mgr)[1]["facilities"]}; self.assertIn(1, ids); self.assertNotIn(2, ids)
        self.assertEqual(self.call("GET", "/api/forecast?facility=1", ck=mgr)[0], 422)
    def test_s39_manager_map_excludes_partner_routes_and_totals(self):
        mgr = self.login("manager1"); self.setup_scenario()
        map_data = {"risks": [{"facility": f} for f in (1, 2, 3, 4)], "transfers": [
            {"src": 2, "dst": 1, "qty": 5, "medicine_name": "Medicine 1"},
            {"src": 1, "dst": 3, "qty": 7, "medicine_name": "Medicine 1"},
            {"src": 2, "dst": 3, "qty": 11, "medicine_name": "Medicine 1"},
        ]}
        with patch.object(ms, "recs", return_value=map_data):
            status, response, _ = self.call("GET", "/api/map", ck=mgr)
        self.assertEqual(status, 200)
        self.assertEqual({f["id"] for f in response["facilities"]}, {1, 2, 3})
        self.assertEqual({(link["src"], link["dst"]) for link in response["links"]}, {(2, 1), (1, 3)})
        partner = next(f for f in response["facilities"] if f["id"] == 2)
        self.assertEqual(partner["surplus_units"], 5)
    def test_i05_ai_recommendations_are_grounded(self):
        ck = self.login("admin"); self.setup_scenario()
        r = self.call("GET", "/api/ai?category=transfer&limit=25", ck=ck)[1]; self.assertTrue(r["items"])
        for it in r["items"]:
            for k in ("issue", "why", "action", "effect", "title"): self.assertTrue(it[k], k)
            tr = it["transfer"]; self.assertGreaterEqual(tr["src_qty"] - tr["qty"], tr["src_safety"])   # safety stock respected in every proposal
        self.assertEqual(self.call("GET", "/api/ai?limit=x", ck=ck)[0], 422)
    def test_i06_report_export(self):
        ck = self.login("admin"); s, b, h = self.call("GET", "/api/report?kind=stockout", ck=ck)
        self.assertEqual(s, 200); self.assertIn("text/csv", h["Content-Type"]); self.assertTrue(b.startswith(b"facility_name,medicine_name"))
        self.assertEqual(self.call("GET", "/api/report?kind=../../x", ck=ck)[0], 422); self.assertEqual(self.call("GET", "/api/report?kind=stockout")[0], 401)
        self.assertEqual(ms.csv_bytes([{"a": "=1+1"}], ["a"]).decode().splitlines()[1], "'=1+1")
    def test_s99_rate_limit(self):
        codes = [self.call("POST", "/api/login", {"username": "rl_user", "password": "bad"})[0] for _ in range(7)]
        self.assertEqual(codes[:5], [401] * 5); self.assertEqual(codes[5:], [429, 429])
    # ---- integration ----
    def test_i01_recommendation_flow_and_cache(self):
        ck = self.login("admin"); self.setup_scenario()
        r = self.call("GET", "/api/recommendations?section=transfers&facility=1", ck=ck)[1]
        self.assertTrue(any((x["src"], x["dst"], x["qty"]) == (3, 1, 445) for x in r["items"]))
        n = ms.STATS["computes"]; self.call("GET", "/api/recommendations?section=risks", ck=ck); self.assertEqual(ms.STATS["computes"], n)   # cache hit
        self.call("PATCH", f"/api/inventory/{self.inv_id(1)}", {"qty": 6}, ck=ck); self.call("GET", "/api/recommendations", ck=ck)
        self.assertEqual(ms.STATS["computes"], n + 1)   # change invalidates
        self.assertTrue(self.call("GET", "/api/recommendations", ck=ck)[1]["summary"]["simulated"])
        mgr = self.call("GET", "/api/recommendations?section=risks&facility=1", ck=self.login("manager2"))[1]
        self.assertTrue(all(x["facility"] == 2 for x in mgr["items"]))   # a manager cannot widen scope
    def test_recommendation_cache_invalidates_on_date_change(self):
        self.setup_scenario()
        with ms._lock: ms._cache.update(v=-1, date=None, d=None)
        ms.recs(record_generation=False)
        first_date = ms._cache["date"]
        next_date = first_date + timedelta(days=1)
        computes = ms.STATS["computes"]
        with patch.object(ms, "date") as mocked_date:
            mocked_date.today.return_value = next_date
            mocked_date.fromisoformat.side_effect = date.fromisoformat
            ms.recs(record_generation=False)
        self.assertEqual(ms._cache["date"], next_date)
        self.assertEqual(ms.STATS["computes"], computes + 1)
    def test_recommendation_cache_is_not_current_after_concurrent_mutation(self):
        self.setup_scenario()
        inventory_id = self.inv_id(1)
        with ms._lock: ms._cache.update(v=-1, date=None, d=None)
        version = ms.VER[0]
        analyze = ms.analyze
        def mutate_after_calculation(rows, today, proposed=()):
            result = analyze(rows, today, proposed)
            with ms.conn() as c: c.execute("UPDATE inventory SET qty=qty+1 WHERE id=?", (inventory_id,))
            ms.VER[0] += 1
            return result
        with patch.object(ms, "analyze", side_effect=mutate_after_calculation):
            result = ms.recs(record_generation=False)
        self.assertTrue(result["risks"] is not None)
        self.assertEqual(ms.VER[0], version + 1)
        self.assertNotEqual(ms._cache["v"], ms.VER[0])
        ms.recs(record_generation=False)
        self.assertEqual(ms._cache["v"], ms.VER[0])
    def test_i04_worked_example_from_problem_statement(self):
        self.assertEqual(self.call("GET", "/api/example", ck=self.login("admin"))[0], 200)
        e = self.call("GET", "/api/example", ck=self.login("researcher"))[1]
        x = [i["qty"] for i in e["inventory"] if i["medicine_name"] == "Medicine X"]; self.assertEqual(x, [5, 100, 20])
        a = next(r for r in e["risks"] if r["facility_name"] == "Facility A" and r["medicine_name"] == "Medicine X")
        self.assertTrue(3.5 <= a["cover_days"] <= 4.6, a["cover_days"])
        self.assertTrue(any((t["src_name"], t["dst_name"], t["medicine_name"]) == ("Facility B", "Facility A", "Medicine X") for t in e["transfers"]))
        self.assertTrue(any(r["facility_name"] == "Facility B" and r["medicine_name"] == "Medicine X" for r in e["expiring"]))
        self.assertIn("Facility B", a["action"])
    def test_i02_evaluation(self):
        e = self.call("GET", "/api/evaluation", ck=self.login("researcher"))[1]
        self.assertGreater(e["series"], 5); self.assertGreaterEqual(e["stockout"]["f1"], 0); self.assertGreater(e["mae"], 0)
        self.assertIn("operational_8_week_mean", e)
        self.assertEqual(e["operational_8_week_mean"]["label"],
                         "Operational 8-week historical mean (statistical baseline)")
        for key in ("alpha", "mae", "rmse", "wape_pct", "naive_mae", "stockout"):
            self.assertIn(key, e)
        self.assertEqual(e, self.call("GET", "/api/evaluation", ck=self.login("researcher"))[1])
        status, report, _ = self.call("GET", "/api/report?kind=evaluation", ck=self.login("admin"))
        self.assertEqual(status, 200)
        self.assertIn(b"operational_8_week_mean_mae", report)
        self.assertIn(b"operational_8_week_mean_stockout_f1", report)
    def test_evaluation_operational_mean_uses_prior_eight_weeks_and_is_deterministic(self):
        result = ms.evaluate()
        baseline = result["operational_8_week_mean"]
        self.assertEqual(baseline["window_weeks"], 8)
        with ms.conn() as c:
            data = defaultdict(list)
            for f, m, w, q in c.execute("""SELECT k.facility_id,k.medicine_id,k.week,k.qty FROM consumption k JOIN inventory i
                  ON i.facility_id=k.facility_id AND i.medicine_id=k.medicine_id
                  WHERE i.id%13=0 ORDER BY 1,2,3"""):
                data[(f, m)].append(q)
        series = [values for values in data.values() if len(values) == 104]
        errors = [sum(values[week - 8:week]) / 8 - values[week]
                  for values in series for week in range(91, 104)]
        expected_mae = round(sum(map(abs, errors)) / len(errors), 2)
        self.assertEqual(baseline["mae"], expected_mae)
        self.assertEqual(result, ms.evaluate())

if __name__ == "__main__": unittest.main(verbosity=2)
