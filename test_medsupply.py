import os, json, sqlite3, tempfile, threading, unittest, urllib.request, urllib.error
from datetime import date, timedelta
os.environ["MS_RATE"] = "100000"
os.environ["MS_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")
import medsupply as ms
ms.ACCESS = "open"   # most tests assume the open demo mode

PW = "test-pass-123"
TODAY = date.today()
def row(f, m, qty, rate, lead=10, safety=50, days=300, x=0, y=0):
    return dict(f=f, fn=f"F{f}", m=m, mn=f"M{m}", qty=qty, rate=rate, lead=lead, safety=safety, x=x, y=y,
                expiry=(TODAY + timedelta(days=days)).isoformat())

class Engine(unittest.TestCase):
    def test_stockout_flagged_and_not_flagged(self):
        d = ms.analyze([row(1, 1, 5, 10), row(2, 1, 1000, 10)], TODAY)
        self.assertEqual([r["facility"] for r in d["risks"]], [1])
    def test_zero_rate_never_stockout(self):
        self.assertEqual(ms.analyze([row(1, 1, 0, 0)], TODAY)["risks"], [])
    def test_boundary_cover_equals_window(self):   # cover == lead+7 is not yet a risk
        self.assertEqual(ms.analyze([row(1, 1, 170, 10)], TODAY)["risks"], [])
        self.assertEqual(len(ms.analyze([row(1, 1, 169, 10)], TODAY)["risks"]), 1)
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
        d = ms.analyze([row(1, 1, 5, 10)], TODAY, proposed=[(1, 1, 100)])
        self.assertEqual(d["procurement"][0]["order_qty"], 345)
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

class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        ms.seed(n_fac=30, n_med=20, per=8, password=PW)
        with ms.conn() as c:
            c.execute("INSERT INTO users(username,pw,role,facility_id) VALUES('manager3',?, 'manager',3)", (ms.hash_pw(PW),))
        cls.srv = ms.serve(0); cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
    @classmethod
    def tearDownClass(cls): cls.srv.shutdown()
    def call(self, m, p, b=None, ck=None, hdr=True):
        h = {"Content-Type": "application/json"}
        if hdr: h["X-Requested-With"] = "ms"
        if ck: h["Cookie"] = ck
        rq = urllib.request.Request(f"http://127.0.0.1:{self.port}{p}", method=m, headers=h, data=json.dumps(b).encode() if b is not None else None)
        try: r = urllib.request.urlopen(rq)
        except urllib.error.HTTPError as e: r = e
        raw = r.read()
        try: return r.status, json.loads(raw), r.headers
        except ValueError: return r.status, raw, r.headers
    _cks = {}
    def login(self, u):
        if u in Api._cks: return Api._cks[u]
        s, _, h = self.call("POST", "/api/login", {"username": u, "password": PW}); self.assertEqual(s, 200)
        Api._cks[u] = h["Set-Cookie"].split(";")[0]; return Api._cks[u]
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
    def inv_id(self, f, m=1):
        with ms.conn() as c: return c.execute("SELECT id FROM inventory WHERE facility_id=? AND medicine_id=?", (f, m)).fetchone()[0]

    # ---- security ----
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
        self.assertEqual(self.call("POST", f"/api/transfers/{tid}/approve", {}, ck=self.login("manager3"))[0], 200)   # supplying facility manager
        self.assertEqual(self.call("POST", f"/api/transfers/{tid}/approve", {}, ck=adm)[0], 409)                      # duplicate request
        with ms.conn() as c:
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE id=?", (self.inv_id(3),)).fetchone()[0], src_before - 445)
            self.assertEqual(c.execute("SELECT qty FROM inventory WHERE id=?", (self.inv_id(1),)).fetchone()[0], 450)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM audit WHERE action='transfer_approved'").fetchone()[0], 1)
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
    def test_i04_worked_example_from_problem_statement(self):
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

if __name__ == "__main__": unittest.main(verbosity=2)
