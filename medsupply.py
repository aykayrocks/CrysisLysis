"""CrysisLysis backend: stockout, expiry, redistribution and procurement engine plus a secure API.
Standard library only (no third-party dependencies). All data is synthetic."""
import os, re, io, csv, itertools, sqlite3, json, hashlib, hmac, secrets, time, math, random, threading, queue, contextlib, ipaddress, socket, logging
from collections import defaultdict, deque
from datetime import date, timedelta
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

HORIZON, TARGET_DAYS, KM_PER_DAY, SHELF_MARGIN, EXPIRY_WINDOW = 7, 30, 350, 14, 60
PROD = os.environ.get("MS_PROD") == "1"
HERE = os.path.dirname(os.path.abspath(__file__))

SCHEMA = """
CREATE TABLE IF NOT EXISTS facilities(id INTEGER PRIMARY KEY,name TEXT NOT NULL,x REAL NOT NULL,y REAL NOT NULL);
CREATE TABLE IF NOT EXISTS medicines(id INTEGER PRIMARY KEY,name TEXT NOT NULL,lead_days INTEGER NOT NULL CHECK(lead_days>0));
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,pw TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('admin','manager','researcher')),facility_id INTEGER REFERENCES facilities(id));
CREATE TABLE IF NOT EXISTS inventory(id INTEGER PRIMARY KEY,facility_id INTEGER NOT NULL REFERENCES facilities(id),
  medicine_id INTEGER NOT NULL REFERENCES medicines(id),qty INTEGER NOT NULL CHECK(qty>=0),expiry TEXT NOT NULL,
  safety INTEGER NOT NULL CHECK(safety>=0),rate REAL NOT NULL CHECK(rate>=0),UNIQUE(facility_id,medicine_id));
CREATE INDEX IF NOT EXISTS ix_inv_med ON inventory(medicine_id);
CREATE TABLE IF NOT EXISTS consumption(facility_id INTEGER,medicine_id INTEGER,week INTEGER,qty INTEGER,
  PRIMARY KEY(facility_id,medicine_id,week),FOREIGN KEY(facility_id) REFERENCES facilities(id),
  FOREIGN KEY(medicine_id) REFERENCES medicines(id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS transfers(id INTEGER PRIMARY KEY,src INTEGER NOT NULL,dst INTEGER NOT NULL,medicine_id INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK(qty>0),status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN('proposed','executed')),
  created_by INTEGER REFERENCES users(id),approved_by INTEGER REFERENCES users(id),
  FOREIGN KEY(src) REFERENCES facilities(id),FOREIGN KEY(dst) REFERENCES facilities(id),
  FOREIGN KEY(medicine_id) REFERENCES medicines(id));
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,ts TEXT NOT NULL,user_id INTEGER REFERENCES users(id),action TEXT NOT NULL,detail TEXT);
CREATE TRIGGER IF NOT EXISTS audit_no_upd BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_del BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
"""

# ---------- database access (small connection pool, parameterised queries only) ----------
_pools = {}
_SCHEMA_VERSION = 1
_SCHEMA_LOCK = threading.Lock()
_NEW_FOREIGN_KEYS = {
    "consumption": {
        ("facilities", "facility_id", "id"),
        ("medicines", "medicine_id", "id"),
    },
    "transfers": {
        ("facilities", "src", "id"),
        ("facilities", "dst", "id"),
        ("medicines", "medicine_id", "id"),
        ("users", "created_by", "id"),
        ("users", "approved_by", "id"),
    },
    "audit": {("users", "user_id", "id")},
}

@contextlib.contextmanager
def conn():
    path = os.environ.get("MS_DB", os.path.join(HERE, "medsupply.db"))
    p = _pools.setdefault(path, queue.LifoQueue())
    try: c = p.get_nowait()
    except queue.Empty:
        c = sqlite3.connect(path, timeout=10, check_same_thread=False, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        if c.execute("PRAGMA foreign_keys").fetchone()[0] != 1:
            c.close()
            raise RuntimeError("SQLite foreign-key enforcement could not be enabled.")
        c.execute("PRAGMA journal_mode=WAL")
    try: yield c
    finally: p.put(c)

def _foreign_key_definitions(c, table):
    return {(r["table"], r["from"], r["to"]) for r in c.execute(f'PRAGMA foreign_key_list("{table}")')}

def _orphan_counts(c):
    checks = (
        ("users.facility_id -> facilities.id", "SELECT COUNT(*) FROM users x LEFT JOIN facilities p ON p.id=x.facility_id WHERE x.facility_id IS NOT NULL AND p.id IS NULL"),
        ("inventory.facility_id -> facilities.id", "SELECT COUNT(*) FROM inventory x LEFT JOIN facilities p ON p.id=x.facility_id WHERE p.id IS NULL"),
        ("inventory.medicine_id -> medicines.id", "SELECT COUNT(*) FROM inventory x LEFT JOIN medicines p ON p.id=x.medicine_id WHERE p.id IS NULL"),
        ("consumption.facility_id -> facilities.id", "SELECT COUNT(*) FROM consumption x LEFT JOIN facilities p ON p.id=x.facility_id WHERE x.facility_id IS NOT NULL AND p.id IS NULL"),
        ("consumption.medicine_id -> medicines.id", "SELECT COUNT(*) FROM consumption x LEFT JOIN medicines p ON p.id=x.medicine_id WHERE x.medicine_id IS NOT NULL AND p.id IS NULL"),
        ("transfers.src -> facilities.id", "SELECT COUNT(*) FROM transfers x LEFT JOIN facilities p ON p.id=x.src WHERE p.id IS NULL"),
        ("transfers.dst -> facilities.id", "SELECT COUNT(*) FROM transfers x LEFT JOIN facilities p ON p.id=x.dst WHERE p.id IS NULL"),
        ("transfers.medicine_id -> medicines.id", "SELECT COUNT(*) FROM transfers x LEFT JOIN medicines p ON p.id=x.medicine_id WHERE p.id IS NULL"),
        ("transfers.created_by -> users.id", "SELECT COUNT(*) FROM transfers x LEFT JOIN users p ON p.id=x.created_by WHERE x.created_by IS NOT NULL AND p.id IS NULL"),
        ("transfers.approved_by -> users.id", "SELECT COUNT(*) FROM transfers x LEFT JOIN users p ON p.id=x.approved_by WHERE x.approved_by IS NOT NULL AND p.id IS NULL"),
        ("audit.user_id -> users.id", "SELECT COUNT(*) FROM audit x LEFT JOIN users p ON p.id=x.user_id WHERE x.user_id IS NOT NULL AND p.id IS NULL"),
    )
    orphans = {label: c.execute(query).fetchone()[0] for label, query in checks}
    return {label: count for label, count in orphans.items() if count}

def _rebuild_with_foreign_keys(c, table, create_sql, columns):
    saved_objects = c.execute(
        "SELECT sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type,name",
        (table,),
    ).fetchall()
    temporary = table + "__fk_migration"
    c.execute(create_sql)
    column_list = ",".join(columns)
    c.execute(f"INSERT INTO {temporary} ({column_list}) SELECT {column_list} FROM {table}")
    c.execute(f'DROP TABLE "{table}"')
    c.execute(f'ALTER TABLE "{temporary}" RENAME TO "{table}"')
    for row in saved_objects:
        c.execute(row["sql"])

def initialize_database():
    with _SCHEMA_LOCK, conn() as c:
        version = c.execute("PRAGMA user_version").fetchone()[0]
        if version > _SCHEMA_VERSION:
            raise RuntimeError(f"Database schema version {version} is newer than supported version {_SCHEMA_VERSION}.")
        c.executescript(SCHEMA)
        definitions = {table: _foreign_key_definitions(c, table) for table in _NEW_FOREIGN_KEYS}
        missing = {table for table, expected in _NEW_FOREIGN_KEYS.items() if not expected.issubset(definitions[table])}
        if version == _SCHEMA_VERSION and missing:
            raise RuntimeError(f"Database schema version {version} is missing foreign keys for: {', '.join(sorted(missing))}.")
        c.execute("BEGIN IMMEDIATE")
        try:
            violations = [tuple(row) for row in c.execute("PRAGMA foreign_key_check")]
            orphans = _orphan_counts(c)
            if violations or orphans:
                details = "; ".join(f"{name}: {count}" for name, count in sorted(orphans.items()))
                if violations:
                    details = (details + "; " if details else "") + f"declared foreign-key violations: {len(violations)}"
                raise RuntimeError(f"Cannot migrate SQLite foreign keys while orphaned references exist ({details}).")
            if version < _SCHEMA_VERSION:
                if "consumption" in missing:
                    _rebuild_with_foreign_keys(c, "consumption",
                        "CREATE TABLE consumption__fk_migration(facility_id INTEGER,medicine_id INTEGER,week INTEGER,qty INTEGER,"
                        "PRIMARY KEY(facility_id,medicine_id,week),FOREIGN KEY(facility_id) REFERENCES facilities(id),"
                        "FOREIGN KEY(medicine_id) REFERENCES medicines(id)) WITHOUT ROWID",
                        ("facility_id", "medicine_id", "week", "qty"))
                if "transfers" in missing:
                    _rebuild_with_foreign_keys(c, "transfers",
                        "CREATE TABLE transfers__fk_migration(id INTEGER PRIMARY KEY,src INTEGER NOT NULL REFERENCES facilities(id),"
                        "dst INTEGER NOT NULL REFERENCES facilities(id),medicine_id INTEGER NOT NULL REFERENCES medicines(id),"
                        "qty INTEGER NOT NULL CHECK(qty>0),status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN('proposed','executed')),"
                        "created_by INTEGER REFERENCES users(id),approved_by INTEGER REFERENCES users(id))",
                        ("id", "src", "dst", "medicine_id", "qty", "status", "created_by", "approved_by"))
                if "audit" in missing:
                    _rebuild_with_foreign_keys(c, "audit",
                        "CREATE TABLE audit__fk_migration(id INTEGER PRIMARY KEY,ts TEXT NOT NULL,user_id INTEGER REFERENCES users(id),"
                        "action TEXT NOT NULL,detail TEXT)",
                        ("id", "ts", "user_id", "action", "detail"))
            c.execute(f"PRAGMA user_version={_SCHEMA_VERSION}")
            c.execute("COMMIT")
        except BaseException:
            if c.in_transaction: c.execute("ROLLBACK")
            raise

def audit(c, uid, action, detail):
    c.execute("INSERT INTO audit(ts,user_id,action,detail) VALUES(?,?,?,?)",
              (time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), uid, action, json.dumps(detail)[:500]))

def hash_pw(p):
    salt = os.urandom(16)
    return salt.hex() + "$" + hashlib.scrypt(p.encode(), salt=salt, n=2**14, r=8, p=1).hex()
def check_pw(p, stored):
    salt, h = stored.split("$")
    return hmac.compare_digest(hashlib.scrypt(p.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1).hex(), h)

# ---------- synthetic data ----------
GENERIC = ("Paracetamol|Ibuprofen|Amoxicillin|Azithromycin|Ciprofloxacin|Metronidazole|Doxycycline|Cotrimoxazole|Cefixime|Ceftriaxone|Gentamicin|"
  "Oral rehydration salts|Zinc sulfate|Metformin|Glimepiride|Insulin human|Amlodipine|Atenolol|Losartan|Enalapril|Furosemide|Aspirin|Atorvastatin|"
  "Clopidogrel|Salbutamol|Budesonide|Prednisolone|Dexamethasone|Hydrocortisone|Omeprazole|Pantoprazole|Ondansetron|Domperidone|Loperamide|Cetirizine|"
  "Chlorpheniramine|Diazepam|Phenytoin|Carbamazepine|Levetiracetam|Oxytocin|Misoprostol|Iron and folic acid|Vitamin A|Albendazole|"
  "Artemether-lumefantrine|Rifampicin|Isoniazid|Tetanus toxoid|Normal saline").split("|")
DISTRICTS = "Ganjam Khordha Puri Cuttack Balasore Koraput Sundargarh Sambalpur Mayurbhanj Kalahandi Kendrapara Bargarh Jajpur Nayagarh Rayagada".split()
KINDS = ["District Hospital", "Community Health Centre", "Primary Health Centre"]
# The worked example from the problem statement: units on hand, daily use and days to expiry at Facility A, B, C.
EXAMPLE = {"X": ((5, 100, 20), (1.25, .5, 1.0), (100, 40, 200)), "Y": ((80, 10, 15), (2.0, 1.0, 1.0), (200, 200, 200)),
           "Z": ((20, 15, 120), (1.0, 1.0, 1.0), (200, 200, 200))}

def seed(n_fac=500, n_med=100, per=8, weeks=104, rs=7, password=None):
    """Synthetic network. The last 3 facilities and medicines are the worked example (Facility A-C, Medicine X-Z), placed far from the
    rest of the network so only they interact. Consumption is stored as weekly totals (about 416k rows at full scale)."""
    r = random.Random(rs); today = date.today(); ng, mg = n_fac - 3, n_med - 3
    password = password or os.environ.get("MS_SEED_PASSWORD") or secrets.token_urlsafe(9)
    initialize_database()
    with conn() as c:
        c.execute("BEGIN")
        facs = [(i, f"{DISTRICTS[i % 15]} {KINDS[(i // 15) % 3]} {i:03d}", r.uniform(0, 1200), r.uniform(0, 1200)) for i in range(1, ng + 1)]
        facs += [(ng + 1, "Facility A", 3000, 3000), (ng + 2, "Facility B", 3060, 3000), (ng + 3, "Facility C", 3000, 3090)]
        c.executemany("INSERT INTO facilities VALUES(?,?,?,?)", facs)
        meds = [(m, GENERIC[(m - 1) % 50] + (", paediatric" if m > 50 else ""), r.randint(3, 21)) for m in range(1, mg + 1)]
        c.executemany("INSERT INTO medicines VALUES(?,?,?)", meds + [(mg + 1 + j, f"Medicine {k}", 5) for j, k in enumerate(EXAMPLE)])
        base = {m: r.uniform(20, 400) for m in range(1, mg + 1)}
        inv, cons = [], []
        for f in range(1, ng + 1):
            for m in r.sample(range(1, mg + 1), min(per, mg)):
                scale, ph, s = base[m] * r.uniform(.3, 1.5), r.uniform(0, 6.28), []
                for w in range(weeks):
                    d = scale * (1 + .3 * math.sin(2 * math.pi * w / 52 + ph)) * r.uniform(.85, 1.15)
                    s.append(max(0, int(d * (3 if r.random() < .02 else 1))))  # occasional demand spike
                cons += [(f, m, w, q) for w, q in enumerate(s)]
                wk = sum(s[-8:]) / 8
                weeks_cover = r.choices([.5, 1, 2, 5, 8, 12, 20], [3, 3, 4, 45, 25, 12, 8])[0]
                inv.append((f, m, int(wk * weeks_cover), (today + timedelta(days=r.randint(15, 400))).isoformat(), int(wk * .5), 0))
        for j, (qs, rates, exps) in enumerate(EXAMPLE.values()):
            for a in range(3):
                s = [int(rates[a] * 7 * r.uniform(.95, 1.05)) for _ in range(weeks)]
                cons += [(ng + 1 + a, mg + 1 + j, w, q) for w, q in enumerate(s)]
                inv.append((ng + 1 + a, mg + 1 + j, qs[a], (today + timedelta(days=exps[a])).isoformat(), int(rates[a] * 3.5), 0))
        c.executemany("INSERT INTO inventory(facility_id,medicine_id,qty,expiry,safety,rate) VALUES(?,?,?,?,?,?)", inv)
        c.executemany("INSERT INTO consumption VALUES(?,?,?,?)", cons)
        c.execute("""UPDATE inventory SET rate=COALESCE((SELECT AVG(qty) FROM consumption k WHERE k.facility_id=inventory.facility_id
                     AND k.medicine_id=inventory.medicine_id AND k.week>=?),0)/7.0""", (weeks - 8,))
        users = [("admin", "admin", None), ("researcher", "researcher", None), ("manager1", "manager", 1), ("manager2", "manager", 2)]
        c.executemany("INSERT INTO users(username,pw,role,facility_id) VALUES(?,?,?,?)", [(u, hash_pw(password), ro, fa) for u, ro, fa in users])
        c.execute("COMMIT")
    VER[0] += 1
    return password

# ---------- decision engine (deterministic, no LLM) ----------
def uf(n): return f"{n} unit" + ("" if n == 1 else "s")

def analyze(rows, today, proposed=()):
    """rows: dicts f,fn,m,mn,qty,expiry,safety,rate,lead,x,y. proposed: [(src, dst, medicine, qty)] pending transfers."""
    incoming, outgoing = defaultdict(int), defaultdict(int)
    for src, dst, m, q in proposed:
        incoming[(dst, m)] += q
        outgoing[(src, m)] += q
    risks, expiring, surplus = [], [], defaultdict(list)
    for r in rows:
        r["cover"] = r["qty"] / r["rate"] if r["rate"] > 0 else math.inf
        r["target"] = r["rate"] * (r["lead"] + TARGET_DAYS) + r["safety"]
        r["days_exp"] = (date.fromisoformat(r["expiry"]) - today).days
        if r["rate"] > 0 and r["cover"] < r["lead"] + HORIZON: risks.append(r)
        sur = int(r["qty"] - r["target"] - outgoing[(r["f"], r["m"])])
        if sur > 0 and r["days_exp"] > 0: surplus[r["m"]].append([r, sur])
        if r["days_exp"] <= EXPIRY_WINDOW:
            waste = max(0, math.ceil(r["qty"] - r["rate"] * max(0, r["days_exp"])))
            if waste > 0:
                expiring.append(dict(facility=r["f"], facility_name=r["fn"], medicine=r["m"], medicine_name=r["mn"], qty=r["qty"],
                    expiry=r["expiry"], days_left=r["days_exp"], at_risk_of_waste=min(waste, r["qty"]),
                    action="Expired: quarantine and dispose per policy" if r["days_exp"] <= 0 else "Dispense first; offer surplus to nearby facilities"))
    rm = defaultdict(int)
    for r in risks: rm[r["m"]] += 1
    transfers, procurement, out_risks = [], [], []
    for r in sorted(risks, key=lambda r: r["cover"]):
        need = max(0, math.ceil(r["target"] - r["qty"]) - incoming[(r["f"], r["m"])]); got = 0; t0 = len(transfers)
        for s in sorted(surplus.get(r["m"], []), key=lambda s: (s[0]["x"] - r["x"]) ** 2 + (s[0]["y"] - r["y"]) ** 2):
            src = s[0]
            if need <= 0: break
            if src["f"] == r["f"] or s[1] <= 0: continue
            km = math.hypot(src["x"] - r["x"], src["y"] - r["y"]); transit = math.ceil(km / KM_PER_DAY) + 1
            if transit >= r["lead"] or src["days_exp"] < transit + SHELF_MARGIN: continue   # must beat supplier and keep shelf life
            q = min(need, s[1], int(r["rate"] * (src["days_exp"] - transit)))               # destination must be able to use it
            if q <= 0: continue
            s[1] -= q; need -= q; got += q
            transfers.append(dict(src=src["f"], src_name=src["fn"], dst=r["f"], dst_name=r["fn"], medicine=r["m"], medicine_name=r["mn"],
                                  qty=q, transit_days=transit, km=round(km), src_expiry=src["expiry"], dst_qty=r["qty"], dst_rate=round(r["rate"], 2), dst_lead=r["lead"],
                                  src_qty=src["qty"], src_safety=src["safety"], src_days_exp=src["days_exp"]))
        short = max(0.0, r["lead"] - r["cover"])
        why = (f"{uf(r['qty'])} on hand, used at about {r['rate']:.1f} per day, gives {r['cover']:.1f} days of cover. "
               f"Resupply takes {r['lead']} days, so stock is projected to run out {short:.1f} days before an order placed today arrives."
               if short > 0 else f"{uf(r['qty'])} covers {r['cover']:.1f} days, inside the {r['lead']}+{HORIZON} day window "
               f"(supplier lead time plus buffer), so an order is needed now.")
        parts = [f"move {uf(t['qty'])} from {t['src_name']} ({t['transit_days']} days away)" for t in transfers[t0:]]
        if need > 0: parts.append(f"order {uf(need)} from the supplier (arrives in {r['lead']} days)")
        action = ("Recommended: " + " and ".join(parts) + ".") if parts else "No feasible action was found. Escalate to the supply manager."
        if rm[r["m"]] > 1: why += f" {rm[r['m']] - 1} other facilities are also short of this medicine."
        out_risks.append(dict(facility=r["f"], facility_name=r["fn"], medicine=r["m"], medicine_name=r["mn"], qty=r["qty"],
                              daily_use=round(r["rate"], 2), cover_days=round(r["cover"], 1), lead_days=r["lead"], explanation=why, action=action, cover_after=round((r["qty"] + got + max(need, 0)) / r["rate"], 1)))
        if need > 0 or got > 0:
            procurement.append(dict(facility=r["f"], facility_name=r["fn"], medicine=r["m"], medicine_name=r["mn"], order_qty=need,
                                    covered_by_transfers=got, lead_days=r["lead"], on_hand=r["qty"], pending=incoming[(r["f"], r["m"])],
                                    demand=round(r["rate"] * (r["lead"] + TARGET_DAYS)), urgency="Critical" if r["cover"] < r["lead"] else "High",
                                    why=f"Expected use over the {r['lead']}-day lead time plus {TARGET_DAYS} days is {uf(round(r['rate'] * (r['lead'] + TARGET_DAYS)))}, plus {uf(r['safety'])} of safety stock. "
                                        f"On hand: {uf(r['qty'])}. Incoming transfers: {uf(got + incoming[(r['f'], r['m'])])}. Remaining to order: {uf(max(need, 0))}."))
    return dict(risks=out_risks, expiring=sorted(expiring, key=lambda e: e["days_left"]), transfers=transfers, procurement=procurement)

def scope(d, want=None, term=""):
    """Restrict recommendations to one facility and/or a search term (facility or medicine name)."""
    t = term.lower()[:40]
    names = lambda x: (x.get("facility_name") or x["src_name"] + " " + x["dst_name"]).lower()
    ok = lambda x, *ids: (want is None or want in ids) and (not t or t in names(x) or t in x["medicine_name"].lower())
    return dict(risks=[x for x in d["risks"] if ok(x, x["facility"])], expiring=[x for x in d["expiring"] if ok(x, x["facility"])],
                transfers=[x for x in d["transfers"] if ok(x, x["src"], x["dst"])], procurement=[x for x in d["procurement"] if ok(x, x["facility"])])

def build_ai(R, cat, limit):
    """Turn engine outputs into recommendations. Every sentence is assembled from calculated values; nothing is generated freehand."""
    o = {"stockout": [], "transfer": [], "procurement": [], "expiry": []}
    for r in R["risks"][:limit]:
        crit = r["cover_days"] < r["lead_days"]
        o["stockout"].append(dict(id=f"s{r['facility']}-{r['medicine']}", category="stockout", severity="critical" if crit else "warning",
            title=f"{r['medicine_name']} may run out at {r['facility_name']} in {r['cover_days']} days",
            issue="A stockout is predicted before resupply could arrive." if crit else "Stock falls inside the supplier lead time plus a 7-day buffer.",
            facility=r["facility_name"], medicine=r["medicine_name"], facility_id=r["facility"], medicine_id=r["medicine"], why=r["explanation"], action=r["action"],
            effect=f"Days of cover rise from {r['cover_days']} to {r['cover_after']} once the action is complete.",
            data={"On hand": uf(r["qty"]), "Daily use": f"{r['daily_use']} per day", "Days of cover": r["cover_days"], "Supplier lead time": f"{r['lead_days']} days"}))
    for t in R["transfers"][:limit]:
        c0, c1 = t["dst_qty"] / t["dst_rate"], (t["dst_qty"] + t["qty"]) / t["dst_rate"]
        o["transfer"].append(dict(id=f"t{t['src']}-{t['dst']}-{t['medicine']}", category="transfer", severity="info",
            title=f"Move {uf(t['qty'])} of {t['medicine_name']} from {t['src_name']} to {t['dst_name']}",
            issue=f"{t['dst_name']} is short while {t['src_name']} holds surplus.", facility=f"{t['src_name']} to {t['dst_name']}", medicine=t["medicine_name"],
            why=f"{t['dst_name']} has {c0:.1f} days of cover against a {t['dst_lead']}-day supplier lead time. {t['src_name']} keeps {uf(t['src_qty'] - t['qty'])} after the transfer, above its safety stock of {uf(t['src_safety'])}. Transit takes {t['transit_days']} days and the stock expires on {t['src_expiry']}.",
            action="Review the plan, then approve the transfer.", effect=f"{t['dst_name']} cover rises from {c0:.1f} to {c1:.1f} days and {uf(t['qty'])} of purchasing is avoided.",
            data={"Quantity": uf(t["qty"]), "Distance": f"{t['km']} km", "Transit": f"{t['transit_days']} days", "Source expiry": t["src_expiry"]}, transfer=t))
    for q_ in [x for x in R["procurement"] if x["order_qty"] > 0][:limit]:
        o["procurement"].append(dict(id=f"p{q_['facility']}-{q_['medicine']}", category="procurement", severity="critical" if q_["urgency"] == "Critical" else "warning",
            title=f"Order {uf(q_['order_qty'])} of {q_['medicine_name']} for {q_['facility_name']}", issue=f"Stock after transfers is still below the {TARGET_DAYS}-day target.",
            facility=q_["facility_name"], medicine=q_["medicine_name"], why=q_["why"], action=f"Place the order now. The supplier lead time is {q_['lead_days']} days.",
            effect=f"Restores stock to the {TARGET_DAYS}-day target after delivery in about {q_['lead_days']} days.",
            data={"On hand": uf(q_["on_hand"]), "Expected demand": uf(q_["demand"]), "Covered by transfers": uf(q_["covered_by_transfers"]), "Urgency": q_["urgency"]}))
    for e in R["expiring"][:limit]:
        o["expiry"].append(dict(id=f"e{e['facility']}-{e['medicine']}", category="expiry", severity="critical" if e["days_left"] <= 14 else "warning",
            title=f"{uf(e['at_risk_of_waste'])} of {e['medicine_name']} at {e['facility_name']} may expire unused", issue="Stock is likely to expire before it is used.",
            facility=e["facility_name"], medicine=e["medicine_name"],
            why=f"{uf(e['qty'])} on hand expires on {e['expiry']} ({e['days_left']} days). Expected use before then is about {uf(e['qty'] - e['at_risk_of_waste'])}.",
            action=e["action"], effect=f"Using or moving this stock first avoids up to {uf(e['at_risk_of_waste'])} of waste.",
            data={"On hand": uf(e["qty"]), "Expiry": e["expiry"], "Days left": e["days_left"], "Units at risk": e["at_risk_of_waste"]}))
    counts = {"stockout": len(R["risks"]), "transfer": len(R["transfers"]), "procurement": sum(1 for x in R["procurement"] if x["order_qty"] > 0), "expiry": len(R["expiring"])}
    return dict(counts=counts, items=o[cat] if cat in o else [i for grp in itertools.zip_longest(*o.values()) for i in grp if i])

REPORTS = {"stockout": ("risks", ["facility_name", "medicine_name", "qty", "daily_use", "cover_days", "lead_days", "explanation", "action"]),
           "redistribution": ("transfers", ["src_name", "dst_name", "medicine_name", "qty", "transit_days", "km", "src_expiry"]),
           "procurement": ("procurement", ["facility_name", "medicine_name", "on_hand", "demand", "pending", "covered_by_transfers", "order_qty", "lead_days", "urgency", "why"]),
           "expiry": ("expiring", ["facility_name", "medicine_name", "qty", "expiry", "days_left", "at_risk_of_waste", "action"])}
def csv_bytes(rows, cols):
    buf = io.StringIO(); w = csv.writer(buf); w.writerow(cols)
    for r in rows: w.writerow(["'" + v if isinstance(v, str) and v[:1] in "=+-@" else v for v in (r.get(c, "") for c in cols)])   # neutralise spreadsheet formulas
    return buf.getvalue().encode()

SQL_ROWS = """SELECT i.facility_id f,f.name fn,i.medicine_id m,md.name mn,i.qty,i.expiry,i.safety,i.rate,md.lead_days lead,f.x,f.y
              FROM inventory i JOIN facilities f ON f.id=i.facility_id JOIN medicines md ON md.id=i.medicine_id"""
VER, _cache, STATS, _lock = [0], {"v": -1, "date": None, "d": None}, dict(hits=0, computes=0, last_ms=0.0, ai_calls=0, ai_cost_usd=0.0), threading.Lock()

def recs(record_generation=True):
    """Cache recommendations until inventory, pending transfers, or the current date changes."""
    with _lock:
        version, today = VER[0], date.today()
        if _cache["v"] == version and _cache["date"] == today: STATS["hits"] += 1; return _cache["d"]
        t = time.perf_counter()
        with conn() as c:
            c.execute("BEGIN")
            try:
                rows = [dict(x) for x in c.execute(SQL_ROWS)]
                prop = [tuple(x) for x in c.execute("SELECT src,dst,medicine_id,qty FROM transfers WHERE status='proposed'")]
                c.execute("COMMIT")
            finally:
                if c.in_transaction: c.execute("ROLLBACK")
            d = analyze(rows, today, prop)
            if record_generation: audit(c, None, "recommendations_generated", {k: len(v) for k, v in d.items()})
        if VER[0] == version and date.today() == today: _cache.update(v=version, date=today, d=d)
        STATS["computes"] += 1; STATS["last_ms"] = round((time.perf_counter() - t) * 1000, 1)
        return d

# ---------- forecast evaluation on a chronological hold-out ----------
def _ewma(s, a):
    lvl, out = s[0], [None]
    for v in s[1:]: out.append(lvl); lvl = a * v + (1 - a) * lvl
    return out, lvl

def _evaluation_stockout_risk(stock, weekly_rate, lead_days):
    daily_rate = weekly_rate / 7
    cover = stock / daily_rate if daily_rate > 0 else math.inf
    return cover < lead_days + HORIZON

def evaluate(step=13):
    """Compare EWMA and the operational 8-week mean on a sampled, synthetic 104-week holdout.

    EWMA trains on weeks 0-77, selects alpha on 78-90, and tests on 91-103.
    The statistical baseline predicts each test week from the preceding 8 full weeks.
    Stockout evaluation simulates 3.5 weeks of 8-week-mean stock and applies the
    operational cover < lead_days + 7 rule; weekly actuals are prorated uniformly
    for partial lead-time horizons.
    """
    with conn() as c:
        data = defaultdict(list)
        lead_days = {}
        for f, m, lead, w, q in c.execute("""SELECT k.facility_id,k.medicine_id,md.lead_days,k.week,k.qty FROM consumption k JOIN inventory i
              ON i.facility_id=k.facility_id AND i.medicine_id=k.medicine_id JOIN medicines md ON md.id=k.medicine_id
              WHERE i.id%?=0 ORDER BY 1,2,4""", (step,)):
            data[(f, m)].append(q)
            lead_days[(f, m)] = lead
    series = [(s, lead_days[key]) for key, s in data.items() if len(s) == 104]
    def errs(a, lo, hi):
        e, act = [], []
        for s, _ in series:
            p, _ = _ewma(s, a); e += [p[w] - s[w] for w in range(lo, hi)]; act += s[lo:hi]
        return e, act
    best = min((.1, .2, .4, .6), key=lambda a: sum(map(abs, errs(a, 78, 91)[0])))
    e, act = errs(best, 91, 104); n = len(e)
    naive = sum(abs(s[w - 1] - s[w]) for s, _ in series for w in range(91, 104)) / n
    baseline_errors = [sum(s[w - 8:w]) / 8 - s[w] for s, _ in series for w in range(91, 104)]
    baseline_actual = [s[w] for s, _ in series for w in range(91, 104)]

    def stockout_scores(rate_for):
        tp = fp = fn = tn = 0
        for s, lead in series:
            mean = sum(s[83:91]) / 8
            stock = 3.5 * mean
            horizon_days = lead + HORIZON
            full_weeks, remaining_days = divmod(horizon_days, 7)
            future_end = 91 + full_weeks + (1 if remaining_days else 0)
            if future_end > len(s): continue
            actual_demand = sum(s[91:91 + full_weeks])
            if remaining_days: actual_demand += s[91 + full_weeks] * remaining_days / 7
            pred = _evaluation_stockout_risk(stock, rate_for(s, mean), lead)
            true = actual_demand > stock
            tp += pred and true; fp += pred and not true; fn += true and not pred; tn += not pred and not true
        pr = tp / (tp + fp) if tp + fp else 0.0
        rc = tp / (tp + fn) if tp + fn else 0.0
        return dict(tp=tp, fp=fp, fn=fn, tn=tn, precision=round(pr, 3), recall=round(rc, 3),
                    f1=round(2 * pr * rc / (pr + rc), 3) if pr + rc else 0.0)

    stockout = stockout_scores(lambda s, mean: _ewma(s[:91], best)[1])
    baseline_stockout = stockout_scores(lambda s, mean: mean)
    return dict(series=len(series), alpha=best, mae=round(sum(map(abs, e)) / n, 2), rmse=round(math.sqrt(sum(x * x for x in e) / n), 2),
                wape_pct=round(100 * sum(map(abs, e)) / max(1, sum(act)), 1), naive_mae=round(naive, 2), stockout=stockout,
                operational_8_week_mean=dict(
                    label="Operational 8-week historical mean (statistical baseline)", window_weeks=8,
                    mae=round(sum(map(abs, baseline_errors)) / n, 2),
                    rmse=round(math.sqrt(sum(x * x for x in baseline_errors) / n), 2),
                    wape_pct=round(100 * sum(map(abs, baseline_errors)) / max(1, sum(baseline_actual)), 1),
                    stockout=baseline_stockout),
                assumptions=("EWMA uses training weeks 0-77, validation weeks 78-90 to select alpha from 0.1, 0.2, 0.4, and 0.6, "
                    "and test weeks 91-103. The statistical baseline predicts each test week with the mean of the prior 8 complete weeks. "
                    "Stockout tests simulate 3.5 weeks of that 8-week mean as stock and apply cover < lead_days + 7 to each method. "
                    "Observed demand over the lead-time-plus-7-day horizon is estimated from weekly totals, prorating a partial final week uniformly. "
                    "The evaluation samples every 13th inventory row from 104 weeks of synthetic data; results may not generalize to real demand." ))

# ---------- HTTP layer ----------
class HttpErr(Exception):
    def __init__(s, code, msg): s.code, s.msg = code, msg

SESS, _hits, _hl, _DEMO = {}, defaultdict(list), threading.Lock(), {}
_DEMO_META_LOCK = threading.Lock()
_DEMO_SESSION_LOCKS, _DEMO_ENTRY_COUNTS = {}, {}
_DEMO_TOTAL_ENTRIES = 0
_SESSION_SWEEP_INTERVAL = 60
_SESSION_SWEEP_LOCK = threading.Lock()
_last_session_sweep = 0.0
_HITS_PRUNE_INTERVAL, _HITS_MAX_AGE = 300, 3600
_HITS_PRUNE_BATCH, _HITS_MAX_KEYS = 256, 10000
_HITS_OVERFLOW_LIMIT = 5
_HITS_OVERFLOW_FAMILIES = ("api", "login", "loginip", "signup", "sess")
_HITS_OVERFLOW_OTHER = object()
_hit_order = deque()
_overflow_hits = {family: [] for family in _HITS_OVERFLOW_FAMILIES}
_overflow_hits[_HITS_OVERFLOW_OTHER] = []
_last_hits_prune = time.monotonic()
def limited(key, n, win):
    global _last_hits_prune
    now = time.time()
    with _hl:
        monotonic_now = time.monotonic()
        if monotonic_now - _last_hits_prune >= _HITS_PRUNE_INTERVAL:
            for _ in range(min(_HITS_PRUNE_BATCH, len(_hit_order))):
                old_key = _hit_order.popleft()
                timestamps = _hits.get(old_key)
                if timestamps and now - max(timestamps) <= _HITS_MAX_AGE:
                    _hit_order.append(old_key)
                else:
                    _hits.pop(old_key, None)
            _last_hits_prune = monotonic_now
        if key not in _hits and len(_hits) >= _HITS_MAX_KEYS:
            family = key[0] if isinstance(key, tuple) and key and key[0] in _overflow_hits else _HITS_OVERFLOW_OTHER
            overflow = _overflow_hits[family]
            recent = sum(now - t < win for t in overflow)
            overflow[:] = [t for t in overflow if now - t < _HITS_MAX_AGE]
            overflow.append(now)
            if len(overflow) > _HITS_OVERFLOW_LIMIT + 1:
                del overflow[:-(_HITS_OVERFLOW_LIMIT + 1)]
            return recent >= min(n, _HITS_OVERFLOW_LIMIT)
        if key not in _hits: _hit_order.append(key)
        h = [t for t in _hits.get(key, ()) if now - t < win]; h.append(now); _hits[key] = h
        return len(h) > n

def client_ip(peer, forwarded_for=None, trusted_proxies=None):
    """Resolve a client address only when the immediate peer is explicitly trusted."""
    try: current = ipaddress.ip_address(peer)
    except ValueError: return str(peer)
    configured = os.environ.get("MS_TRUSTED_PROXIES", "") if trusted_proxies is None else trusted_proxies
    trusted = []
    for item in configured.split(","):
        item = item.strip()
        if not item: continue
        try: trusted.append(ipaddress.ip_network(item, strict=False))
        except ValueError: continue
    def is_trusted(address): return any(address.version == network.version and address in network for network in trusted)
    if not forwarded_for or not is_trusted(current): return str(current)
    try: chain = [ipaddress.ip_address(part.strip()) for part in forwarded_for.split(",")]
    except ValueError: return str(current)
    for address in reversed(chain):
        if not is_trusted(current): break
        current = address
    return str(current)

def resolve_client_ip(peer, forwarded_ip=None, supplied_secret=None):
    configured_secret = os.environ.get("MS_PROXY_SECRET", "")
    if configured_secret and supplied_secret and hmac.compare_digest(
            configured_secret.encode("utf-8"), supplied_secret.encode("utf-8")):
        try: return str(ipaddress.ip_address(forwarded_ip))
        except (TypeError, ValueError): pass
    return client_ip(peer)

def need_int(b, k, lo=0, hi=10**6):
    v = b.get(k)
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
        raise HttpErr(422, f"'{k}' must be a whole number between {lo} and {hi}.")
    return v

INDEX = open(os.path.join(HERE, "index.html"), "rb").read()
STATIC = os.path.realpath(os.path.join(HERE, "static"))
TYPES = {".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png"}
HEADERS = [("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"),
           ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer"), ("X-Frame-Options", "DENY"), ("Cache-Control", "no-store")]
if PROD: HEADERS.append(("Strict-Transport-Security", "max-age=31536000"))

# MS_ACCESS: "open" = every visitor is an administrator (no sign-in), "readonly" = every visitor is a researcher, "signin" = login required.
# Locally the default is open. With MS_PROD=1 the default is readonly, so a deployment never exposes editing unless you choose it.
ACCESS = os.environ.get("MS_ACCESS") or "readonly"

def _demo_entry_count(st):
    return len(st["inv"]) + len(st["transfers"]) + len(st["procurement"])

@contextlib.contextmanager
def _demo_session_lock(tok):
    with _DEMO_META_LOCK:
        session = SESS.get(tok)
        expired = not session or session[1] < time.time()
        if not expired:
            entry = _DEMO_SESSION_LOCKS.get(tok)
            if entry is None:
                entry = {"lock": threading.Lock(), "refs": 0, "retired": False, "cleaned": False}
                _DEMO_SESSION_LOCKS[tok] = entry
            if not entry["retired"]: entry["refs"] += 1
            else: expired = True
    if expired:
        _expire_session(tok)
        raise HttpErr(401, "Sign in required.")
    acquired = False
    try:
        entry["lock"].acquire()
        acquired = True
        with _DEMO_META_LOCK:
            if entry["retired"]:
                raise HttpErr(401, "Sign in required.")
        yield
    finally:
        if acquired:
            entry["lock"].release()
        with _DEMO_META_LOCK:
            entry["refs"] -= 1
            if (entry["refs"] == 0 and entry["retired"] and entry["cleaned"]
                    and _DEMO_SESSION_LOCKS.get(tok) is entry):
                del _DEMO_SESSION_LOCKS[tok]

def _discard_demo_state_locked(tok):
    global _DEMO_TOTAL_ENTRIES
    _DEMO.pop(tok, None)
    _DEMO_TOTAL_ENTRIES -= _DEMO_ENTRY_COUNTS.pop(tok, 0)
    entry = _DEMO_SESSION_LOCKS.get(tok)
    if entry:
        entry["cleaned"] = True
        if entry["refs"] == 0 and entry["retired"]:
            del _DEMO_SESSION_LOCKS[tok]

def _expire_session(tok):
    with _DEMO_META_LOCK:
        SESS.pop(tok, None)
        entry = _DEMO_SESSION_LOCKS.get(tok)
        if entry:
            entry["retired"] = True
    if entry:
        with entry["lock"]:
            with _DEMO_META_LOCK:
                _discard_demo_state_locked(tok)
    else:
        with _DEMO_META_LOCK:
            _discard_demo_state_locked(tok)

def _sweep_expired_sessions():
    global _last_session_sweep
    if not _SESSION_SWEEP_LOCK.acquire(False):
        return
    try:
        now = time.monotonic()
        if now - _last_session_sweep < _SESSION_SWEEP_INTERVAL:
            return
        cutoff = time.time()
        with _DEMO_META_LOCK:
            expired = [tok for tok, session in SESS.copy().items() if session[1] < cutoff]
        for tok in expired:
            _expire_session(tok)
        _last_session_sweep = time.monotonic()
    finally:
        _SESSION_SWEEP_LOCK.release()

def new_session(uid, visitor=False):
    now = time.time()
    with _DEMO_META_LOCK:
        expired = [k for k, v in SESS.copy().items() if v[1] < now]
    for k in expired:
        _expire_session(k)
    with _DEMO_META_LOCK:
        if len(SESS) > 10000: raise HttpErr(503, "Busy. Please try again shortly.")
        tok = secrets.token_urlsafe(32); SESS[tok] = (uid, now + 3600, visitor)
    return f"sid={tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600" + ("; Secure" if PROD else "")

def _demo_clear_state(tok):
    with _DEMO_META_LOCK:
        _discard_demo_state_locked(tok)

def _demo_get(tok):
    return _DEMO.setdefault(tok, {"inv": {}, "transfers": [], "procurement": {}, "next_id": 1})

_DEMO_MAX_ENTRIES = 1024
_DEMO_MAX_TOTAL_ENTRIES = 65536  # 64 fully populated researcher/visitor sessions
def _demo_require_capacity(st, additional=1):
    if _demo_entry_count(st) + additional > _DEMO_MAX_ENTRIES:
        raise HttpErr(409, "Demo session limit reached. Reset the simulation to continue.")

def _demo_mutate(tok, st, role, additional, operation):
    global _DEMO_TOTAL_ENTRIES
    if role != "researcher":
        _demo_require_capacity(st, additional)
        return operation()
    with _DEMO_META_LOCK:
        current = _demo_entry_count(st)
        accounted = _DEMO_ENTRY_COUNTS.get(tok)
        if accounted is None:
            if _DEMO_TOTAL_ENTRIES + current > _DEMO_MAX_TOTAL_ENTRIES:
                raise HttpErr(409, "Demo capacity is full. Reset a simulation or try again after sessions expire.")
            _DEMO_TOTAL_ENTRIES += current
            if current:
                _DEMO_ENTRY_COUNTS[tok] = current
        elif accounted != current:
            _DEMO_TOTAL_ENTRIES += current - accounted
        _demo_require_capacity(st, additional)
        if _DEMO_TOTAL_ENTRIES + additional > _DEMO_MAX_TOTAL_ENTRIES:
            raise HttpErr(409, "Demo capacity is full. Reset a simulation or try again after sessions expire.")
        try:
            return operation()
        finally:
            updated = _demo_entry_count(st)
            _DEMO_TOTAL_ENTRIES += updated - current
            if updated:
                _DEMO_ENTRY_COUNTS[tok] = updated
            else:
                _DEMO_ENTRY_COUNTS.pop(tok, None)

def _kpi_summary(R, tracked):
    return dict(items_tracked=tracked, at_risk=len(R["risks"]), expiring=len(R["expiring"]),
                waste_units=sum(x["at_risk_of_waste"] for x in R["expiring"]), transfers=len(R["transfers"]),
                units_moved=sum(x["qty"] for x in R["transfers"]), procurement_units=sum(x["order_qty"] for x in R["procurement"]),
                procurement_avoided_units=sum(x["covered_by_transfers"] for x in R["procurement"]), simulated=True,
                expiry_buckets=[sum(1 for x in R["expiring"] if lo <= x["days_left"] <= hi)
                                for lo, hi in ((-9999, 0), (1, 14), (15, 30), (31, 45), (46, 60))])

def _demo_summary(st, facility_id=None):
    if not st["inv"] and not st["transfers"]:
        R = recs(record_generation=False)
        with conn() as c: ic = c.execute("SELECT COUNT(*) FROM inventory").fetchone()[0]
    else:
        with conn() as c:
            rows = [dict(x) for x in c.execute("""SELECT i.id,i.facility_id f,f.name fn,i.medicine_id m,md.name mn,i.qty,i.expiry,i.safety,i.rate,md.lead_days lead,f.x,f.y
                FROM inventory i JOIN facilities f ON f.id=i.facility_id JOIN medicines md ON md.id=i.medicine_id""")]
            prop = [tuple(x) for x in c.execute("SELECT src,dst,medicine_id,qty FROM transfers WHERE status='proposed'")]
        for r in rows:
            ov = st["inv"].get(str(r["id"]))
            if ov is not None: r["qty"] = ov
        for t in st["transfers"]:
            if t["status"] == "proposed": prop.append((t["src"], t["dst"], t["medicine"], t["qty"]))
        R = analyze(rows, date.today(), prop); ic = len(rows)
    if facility_id is not None:
        R = scope(R, facility_id)
        with conn() as c:
            ic = c.execute("SELECT COUNT(*) FROM inventory WHERE facility_id=?", (facility_id,)).fetchone()[0]
    return _kpi_summary(R, ic), R

def _demo_payload(tok, facility_id=None):
    st = _DEMO.get(tok) or {"inv": {}, "transfers": [], "procurement": {}, "next_id": 1}
    summary, _ = _demo_summary(st, facility_id)
    inv, transfers, procurement = st["inv"], st["transfers"], st["procurement"]
    if facility_id is not None:
        with conn() as c:
            inventory_ids = {str(r[0]) for r in c.execute("SELECT id FROM inventory WHERE facility_id=?", (facility_id,))}
        inv = {k: v for k, v in inv.items() if k in inventory_ids}
        transfers = [t for t in transfers if facility_id in (t["src"], t["dst"])]
        procurement = {k: v for k, v in procurement.items() if k.startswith(f"{facility_id}-")}
    active = bool(inv or transfers or procurement)
    return {"active": active, "inv_overrides": inv, "transfers": transfers, "procurement": procurement, "summary": summary}

def session_token(headers):
    cookie = SimpleCookie(headers.get("Cookie", "")).get("sid")
    return cookie.value if cookie else None

class H(BaseHTTPRequestHandler):
    server_version, sys_version = "ms", ""
    def log_message(self, *a): pass
    def handle_expect_100(self):
        self.close_connection = True
        self.send_error(417, "Expectation failed.")
        return False
    def send(self, code, obj, ctype="application/json", extra=()):
        b = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(b)))
        for k, v in HEADERS + list(extra): self.send_header(k, v)
        self.end_headers(); self.wfile.write(b)
    def handle_any(self):
        try: self.dispatch()
        except HttpErr as e: self.send(e.code, {"error": e.msg})
        except Exception:
            logging.exception("Unexpected exception while handling HTTP request")
            self.send(500, {"error": "Something went wrong. Please try again."})   # no internals exposed
    do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = do_OPTIONS = handle_any

    def visitor(self):
        tok = session_token(self.headers)
        with _DEMO_META_LOCK: s = SESS.get(tok) if tok else None
        return bool(s and s[2])
    def auth(self):
        tok = session_token(self.headers)
        with _DEMO_META_LOCK: s = SESS.get(tok) if tok else None
        if not s: raise HttpErr(401, "Sign in required.")
        if s[1] < time.time():
            _expire_session(tok)
            raise HttpErr(401, "Sign in required.")
        with conn() as c: u = c.execute("SELECT * FROM users WHERE id=?", (s[0],)).fetchone()
        if not u: raise HttpErr(401, "Sign in required.")
        return u

    def demo_route(self, m, path, body, role, fac):
        tok = session_token(self.headers) or ""
        if (m, path) == ("GET", "/api/demo"): return 200, _demo_payload(tok, fac)
        if (m, path) == ("POST", "/api/demo/reset"):
            _demo_clear_state(tok)
            return 200, _demo_payload(tok, fac)
        if m == "POST" and path.startswith("/api/demo/inventory/"):
            try: iid = int(path.rsplit("/", 1)[1])
            except ValueError: raise HttpErr(404, "Not found.")
            qty = need_int(body, "qty", 0, 10**6)
            with conn() as c:
                r = c.execute("SELECT id,facility_id FROM inventory WHERE id=?", (iid,)).fetchone()
                if not r or (fac is not None and r["facility_id"] != fac): raise HttpErr(404, "Record not found.")
            st = _demo_get(tok)
            key = str(iid)
            additional = int(key not in st["inv"])
            _demo_mutate(tok, st, role, additional, lambda: st["inv"].__setitem__(key, qty))
            return 200, _demo_payload(tok, fac)
        if (m, path) == ("POST", "/api/demo/transfers"):
            src, dst, med, qty = (need_int(body, k, 1, 10**6) for k in ("src", "dst", "medicine", "qty"))
            if fac is not None and dst != fac: raise HttpErr(403, "You can only propose transfers to your own facility.")
            st = _demo_get(tok); _, R = _demo_summary(st, fac)
            match = next((t for t in R["transfers"] if (t["src"], t["dst"], t["medicine"]) == (src, dst, med)), None)
            if not match or qty > match["qty"]: raise HttpErr(422, "This transfer is not supported by the current recommendations.")
            def propose():
                tid = st["next_id"]; st["next_id"] += 1
                st["transfers"].insert(0, {"id": tid, "src": src, "dst": dst, "src_name": match["src_name"], "dst_name": match["dst_name"],
                                           "medicine": med, "medicine_name": match["medicine_name"], "qty": qty, "status": "proposed"})
                return tid
            tid = _demo_mutate(tok, st, role, 1, propose)
            return 201, {"id": tid, "state": _demo_payload(tok, fac)}
        if m == "POST" and path.startswith("/api/demo/transfers/") and path.endswith("/approve"):
            try: tid = int(path.split("/")[4])
            except ValueError: raise HttpErr(404, "Not found.")
            st = _demo_get(tok)
            t = next((x for x in st["transfers"] if x["id"] == tid), None)
            if not t: raise HttpErr(404, "Transfer not found.")
            if fac is not None and t["src"] != fac: raise HttpErr(403, "You can only approve transfers from your own facility.")
            if t["status"] != "proposed": raise HttpErr(409, "Transfer already processed.")
            with conn() as c:
                s = c.execute("SELECT id,qty,safety FROM inventory WHERE facility_id=? AND medicine_id=?", (t["src"], t["medicine"])).fetchone()
                d = c.execute("SELECT id,qty FROM inventory WHERE facility_id=? AND medicine_id=?", (t["dst"], t["medicine"])).fetchone()
            if not s or not d: raise HttpErr(422, "Inventory record not found.")
            sq = st["inv"].get(str(s["id"]), s["qty"]); dq = st["inv"].get(str(d["id"]), d["qty"])
            if sq - t["qty"] < s["safety"]: raise HttpErr(422, "Stock has changed; the source can no longer spare this quantity.")
            new_inventory = {str(s["id"]), str(d["id"])} - st["inv"].keys()
            additional = len(new_inventory)
            def approve():
                st["inv"][str(s["id"])] = sq - t["qty"]; st["inv"][str(d["id"])] = dq + t["qty"]
                t["status"] = "executed"
            _demo_mutate(tok, st, role, additional, approve)
            return 200, {"id": tid, "status": "executed", "state": _demo_payload(tok, fac)}
        if (m, path) == ("POST", "/api/demo/procurement"):
            f_id, m_id = need_int(body, "facility", 1, 10**6), need_int(body, "medicine", 1, 10**6)
            if fac is not None and f_id != fac: raise HttpErr(403, "You can only decide procurement for your own facility.")
            status = str(body.get("status", ""))
            if status not in ("approved", "deferred", "pending"): raise HttpErr(422, "Invalid decision status.")
            st = _demo_get(tok); key = f"{f_id}-{m_id}"
            if status == "pending":
                _demo_mutate(tok, st, role, 0, lambda: st["procurement"].pop(key, None))
            else:
                additional = int(key not in st["procurement"])
                _demo_mutate(tok, st, role, additional, lambda: st["procurement"].__setitem__(key, status))
            return 200, _demo_payload(tok, fac)
        raise HttpErr(404, "Not found.")

    def transfer_route(self, m, path, body, user, role, fac):
        """Handle persistent transfer listing, proposal creation, and approval."""
        if (m, path) == ("GET", "/api/transfers"):
            with conn() as c:
                rows = c.execute("""SELECT t.id,t.src,t.dst,fs.name src_name,fd.name dst_name,md.name medicine_name,t.qty,t.status FROM transfers t JOIN medicines md ON md.id=t.medicine_id JOIN facilities fs ON fs.id=t.src JOIN facilities fd ON fd.id=t.dst
                    WHERE (? IS NULL OR t.src=? OR t.dst=?) ORDER BY t.id DESC LIMIT 40""", (fac, fac, fac)).fetchall()
            return 200, [dict(x) for x in rows]

        if (m, path) == ("POST", "/api/transfers"):
            src, dst, med, qty = (need_int(body, k, 1, 10**6) for k in ("src", "dst", "medicine", "qty"))
            if role == "researcher" or (role == "manager" and dst != fac): raise HttpErr(403, "Not permitted.")
            with conn() as c:
                c.execute("BEGIN IMMEDIATE")
                try:
                    rows = [dict(x) for x in c.execute(SQL_ROWS)]
                    prop = [tuple(x) for x in c.execute("SELECT src,dst,medicine_id,qty FROM transfers WHERE status='proposed'")]
                    current = analyze(rows, date.today(), prop)
                    match = next((t for t in current["transfers"] if (t["src"], t["dst"], t["medicine"]) == (src, dst, med)), None)
                    if not match or qty > match["qty"]: raise HttpErr(422, "This transfer is not supported by the current recommendations.")
                    if c.execute("SELECT 1 FROM transfers WHERE src=? AND dst=? AND medicine_id=? AND status='proposed'", (src, dst, med)).fetchone():
                        raise HttpErr(409, "This transfer is already proposed.")
                    tid = c.execute("INSERT INTO transfers(src,dst,medicine_id,qty,created_by) VALUES(?,?,?,?,?)", (src, dst, med, qty, user["id"])).lastrowid
                    audit(c, user["id"], "transfer_proposed", {"id": tid, "src": src, "dst": dst, "medicine": med, "qty": qty})
                    c.execute("COMMIT")
                except BaseException:
                    c.execute("ROLLBACK")
                    raise
            VER[0] += 1
            return 201, {"id": tid}

        if m == "POST" and path.startswith("/api/transfers/") and path.endswith("/approve"):
            try: tid = int(path.split("/")[3])
            except ValueError: raise HttpErr(404, "Not found.")
            with conn() as c:
                c.execute("BEGIN IMMEDIATE")
                try:
                    t = c.execute("SELECT * FROM transfers WHERE id=?", (tid,)).fetchone()
                    if not t: raise HttpErr(404, "Transfer not found.")
                    if role != "admin" and not (role == "manager" and fac == t["src"]): raise HttpErr(403, "Only the supplying facility's manager or an administrator can approve.")
                    if t["status"] != "proposed": raise HttpErr(409, "Transfer already processed.")
                    s = c.execute("SELECT i.*,md.lead_days FROM inventory i JOIN medicines md ON md.id=i.medicine_id WHERE i.facility_id=? AND i.medicine_id=?", (t["src"], t["medicine_id"])).fetchone()
                    d = c.execute("SELECT * FROM inventory WHERE facility_id=? AND medicine_id=?", (t["dst"], t["medicine_id"])).fetchone()
                    if not s or not d or s["qty"] - t["qty"] < s["safety"]: raise HttpErr(422, "Stock has changed; the source can no longer spare this quantity.")
                    pending_out = c.execute("SELECT COALESCE(SUM(qty),0) FROM transfers WHERE src=? AND medicine_id=? AND status='proposed'", (t["src"], t["medicine_id"])).fetchone()[0]
                    target = s["rate"] * (s["lead_days"] + TARGET_DAYS) + s["safety"]
                    if s["qty"] - pending_out < target: raise HttpErr(422, "Pending transfers would take the source below its target stock.")
                    rows = [dict(x) for x in c.execute(SQL_ROWS)]
                    pending = [tuple(x) for x in c.execute(
                        "SELECT src,dst,medicine_id,qty FROM transfers WHERE status='proposed' AND id<>?", (tid,))]
                    current = analyze(rows, date.today(), pending)
                    match = next((x for x in current["transfers"]
                                  if (x["src"], x["dst"], x["medicine"]) == (t["src"], t["dst"], t["medicine_id"])), None)
                    if not match or t["qty"] > match["qty"]:
                        raise HttpErr(422, "Transfer is no longer supported by current recommendations.")
                    c.execute("UPDATE inventory SET qty=qty-? WHERE id=?", (t["qty"], s["id"]))
                    c.execute("UPDATE inventory SET qty=qty+? WHERE id=?", (t["qty"], d["id"]))
                    c.execute("UPDATE transfers SET status='executed',approved_by=? WHERE id=?", (user["id"], tid))
                    audit(c, user["id"], "transfer_approved", {"id": tid, "qty": t["qty"], "src": t["src"], "dst": t["dst"]})
                    c.execute("COMMIT")
                except BaseException:
                    c.execute("ROLLBACK")
                    raise
            VER[0] += 1
            return 200, {"id": tid, "status": "executed"}

        return None

    def dispatch(self):
        _sweep_expired_sessions()
        m = self.command
        if self.headers.get_all("Expect", []):
            self.close_connection = True
            raise HttpErr(417, "Expectation failed.")
        if m != "GET" and self.headers.get_all("Transfer-Encoding", []):
            self.close_connection = True
            raise HttpErr(501, "Transfer-Encoding is not supported.")
        u = urlparse(self.path); path = u.path
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if m == "GET" and path == "/": return self.send(200, INDEX, "text/html; charset=utf-8")
        if m == "GET" and path.startswith("/static/"):
            full = os.path.realpath(os.path.join(STATIC, path[8:]))
            if not re.fullmatch(r"[A-Za-z0-9_./-]+", path[8:]) or ".." in path or not full.startswith(STATIC + os.sep) or not os.path.isfile(full): raise HttpErr(404, "Not found.")
            with open(full, "rb") as fh: return self.send(200, fh.read(), TYPES.get(os.path.splitext(full)[1], "application/octet-stream"))
        if not path.startswith("/api/"): raise HttpErr(404, "Not found.")
        if m == "OPTIONS": raise HttpErr(405, "Method not allowed.")
        ip = resolve_client_ip(self.client_address[0], self.headers.get("X-MS-Client-IP"),
                                self.headers.get("X-MS-Proxy-Secret"))
        if limited(("api", ip), int(os.environ.get("MS_RATE", 1200)), 60): raise HttpErr(429, "Too many requests. Please wait a minute.")
        body = {}
        if m != "GET":
            if self.headers.get("X-Requested-With") != "ms": raise HttpErr(403, "Missing request header.")
            lengths = self.headers.get_all("Content-Length", [])
            if len(lengths) > 1 or (lengths and not re.fullmatch(r"[0-9]+", lengths[0])):
                raise HttpErr(400, "Invalid Content-Length.")
            try: n = int(lengths[0]) if lengths else 0
            except ValueError: raise HttpErr(400, "Invalid Content-Length.")
            if n > 4096: raise HttpErr(413, "Request too large.")
            if n:
                try: data = self.rfile.read(n)
                except (socket.timeout, TimeoutError):
                    self.close_connection = True
                    raise HttpErr(408, "Request body timed out.")
                if len(data) != n: raise HttpErr(400, "Incomplete request body.")
                try: body = json.loads(data)
                except ValueError: raise HttpErr(400, "Invalid JSON.")
                if not isinstance(body, dict): raise HttpErr(400, "Invalid JSON.")
        if (m, path) == ("POST", "/api/login"):
            name, pw = str(body.get("username", ""))[:64], str(body.get("password", ""))[:128]
            if limited(("login", ip, name.lower()), 5, 60) or limited(("loginip", ip), 30, 60):
                raise HttpErr(429, "Too many sign-in attempts. Wait a minute and try again.")
            with conn() as c:
                r = c.execute("SELECT * FROM users WHERE username=?", (name,)).fetchone()
                ok = bool(r) and not (ACCESS == "readonly" and r["role"] in ("admin", "manager")) and check_pw(pw, r["pw"])
                audit(c, r["id"] if r else None, "login_ok" if ok else "login_failed", {"username": name})
            if not ok: raise HttpErr(401, "Incorrect username or password.")
            ck = new_session(r["id"])
            return self.send(200, {"username": r["username"], "role": r["role"], "facility_id": r["facility_id"]}, extra=[("Set-Cookie", ck)])
        if (m, path) == ("POST", "/api/signup"):   # self-service accounts are always read-only researchers
            name, pw = str(body.get("username", ""))[:64], str(body.get("password", ""))[:128]
            if limited(("signup", ip), 5, 3600): raise HttpErr(429, "Too many sign-up attempts. Try again later.")
            if not re.fullmatch(r"[a-z0-9_]{3,32}", name) or len(pw) < 10:
                raise HttpErr(422, "Use 3 to 32 lowercase letters, digits or underscores for the username, and at least 10 characters for the password.")
            try:
                with conn() as c:
                    uid = c.execute("INSERT INTO users(username,pw,role,facility_id) VALUES(?,?, 'researcher', NULL)", (name, hash_pw(pw))).lastrowid
                    audit(c, uid, "signup", {"username": name})
            except sqlite3.IntegrityError: raise HttpErr(409, "That username is already taken.")
            return self.send(201, {"username": name, "role": "researcher", "facility_id": None, "visitor": False}, extra=[("Set-Cookie", new_session(uid))])
        if (m, path) == ("GET", "/api/session"):
            try: u0 = self.auth()
            except HttpErr:
                if ACCESS not in ("open", "readonly"): raise
                if limited(("sess", ip), 30, 60): raise HttpErr(429, "Too many requests. Please wait a minute.")
                with conn() as c: u0 = c.execute("SELECT * FROM users WHERE username=?", ("admin" if ACCESS == "open" else "researcher",)).fetchone()
                if not u0: raise HttpErr(401, "Sign in required.")
                return self.send(200, {"username": u0["username"], "role": u0["role"], "facility_id": None, "visitor": True}, extra=[("Set-Cookie", new_session(u0["id"], True))])
            return self.send(200, {"username": u0["username"], "role": u0["role"], "facility_id": u0["facility_id"], "visitor": self.visitor()})
        user = self.auth(); role = user["role"]; fac = user["facility_id"] if role == "manager" else None
        if (m, path) == ("POST", "/api/logout"):
            tok = session_token(self.headers)
            if tok: _expire_session(tok)
            return self.send(200, {})
        if path.startswith("/api/demo"):
            tok = session_token(self.headers) or ""
            with _demo_session_lock(tok):
                code, payload = self.demo_route(m, path, body, role, fac)
                response_body = json.dumps(payload).encode()
            return self.send(code, response_body)
        if (m, path) == ("GET", "/api/me"): return self.send(200, {"username": user["username"], "role": role, "facility_id": user["facility_id"], "visitor": self.visitor()})
        if path == "/api/audit":
            if m != "GET": raise HttpErr(405, "Audit logs are read-only.")
            if role != "admin": raise HttpErr(403, "Not permitted.")
            with conn() as c: return self.send(200, [dict(x) for x in c.execute("SELECT * FROM audit ORDER BY id DESC LIMIT 100")])
        if (m, path) == ("GET", "/api/recommendations"):
            d = recs(); want = fac
            if want is None and q.get("facility"):
                try: want = int(q["facility"])
                except ValueError: raise HttpErr(422, "Invalid facility.")
            R = scope(d, want, q.get("q", ""))
            with conn() as c:
                tracked = c.execute("SELECT COUNT(*) FROM inventory" + (" WHERE facility_id=?" if want else ""), (want,) if want else ()).fetchone()[0]
            summary = _kpi_summary(R, tracked)
            sec = q.get("section")
            if sec is None: return self.send(200, dict(summary=summary))
            if sec not in R: raise HttpErr(422, "Unknown section.")
            try: page = max(0, min(int(q.get("page", 0)), 10000)); lim = max(1, min(int(q.get("limit", 25)), 25))
            except ValueError: raise HttpErr(422, "Invalid page.")
            return self.send(200, dict(summary=summary, items=R[sec][page * lim:(page + 1) * lim], page=page, total=len(R[sec]), limit=lim))
        if (m, path) == ("GET", "/api/example"):
            if fac is not None: raise HttpErr(403, "This worked example includes multiple facilities.")
            d = recs()
            with conn() as c:
                fs = c.execute("SELECT id,name FROM facilities WHERE name IN ('Facility A','Facility B','Facility C') ORDER BY name").fetchall()
                ids = [f["id"] for f in fs]
                inv = c.execute("SELECT i.facility_id,md.name medicine_name,i.qty,i.expiry,i.rate FROM inventory i JOIN medicines md ON md.id=i.medicine_id "
                                "WHERE i.facility_id IN (?,?,?) ORDER BY md.name,i.facility_id", ids).fetchall()
            s = set(ids)
            return self.send(200, dict(facilities=[dict(x) for x in fs], inventory=[dict(x) for x in inv],
                                       risks=[x for x in d["risks"] if x["facility"] in s], transfers=[x for x in d["transfers"] if x["dst"] in s],
                                       expiring=[x for x in d["expiring"] if x["facility"] in s], procurement=[x for x in d["procurement"] if x["facility"] in s]))
        if (m, path) == ("GET", "/api/forecast"):
            try: f, med = int(q.get("facility", "")), int(q.get("medicine", ""))
            except ValueError: raise HttpErr(422, "facility and medicine are required.")
            if fac is not None and f != fac: raise HttpErr(403, "You can only view your own facility.")
            with conn() as c:
                i = c.execute("""SELECT i.qty,i.rate,i.expiry,i.safety,md.lead_days lead,md.name mn,fa.name fn FROM inventory i JOIN medicines md ON md.id=i.medicine_id
                                 JOIN facilities fa ON fa.id=i.facility_id WHERE i.facility_id=? AND i.medicine_id=?""", (f, med)).fetchone()
                hist = [x[0] for x in c.execute("SELECT qty FROM consumption WHERE facility_id=? AND medicine_id=? ORDER BY week DESC LIMIT 12", (f, med))][::-1]
            if not i: raise HttpErr(404, "Record not found.")
            cover = round(i["qty"] / i["rate"], 1) if i["rate"] > 0 else None
            return self.send(200, dict(facility_name=i["fn"], medicine_name=i["mn"], qty=i["qty"], rate=round(i["rate"], 2), lead_days=i["lead"], safety=i["safety"],
                expiry=i["expiry"], cover=cover, projected=[max(0, round(i["qty"] - i["rate"] * d, 1)) for d in range(31)], history=hist))
        if (m, path) == ("GET", "/api/map"):
            d = recs()
            map_transfers = d["transfers"] if fac is None else [t for t in d["transfers"] if fac in (t["src"], t["dst"])]
            keep = None if fac is None else {fac} | {t["src"] for t in map_transfers} | {t["dst"] for t in map_transfers}
            risk, surplus, links = defaultdict(int), defaultdict(int), map_transfers[:25]
            for x in d["risks"]:
                if keep is None or x["facility"] in keep: risk[x["facility"]] += 1
            for t in map_transfers: surplus[t["src"]] += t["qty"]
            with conn() as c: fs = c.execute("SELECT id,name,x,y FROM facilities WHERE x<1500").fetchall()
            return self.send(200, dict(facilities=[dict(id=f["id"], name=f["name"], x=f["x"], y=f["y"], at_risk=risk.get(f["id"], 0), surplus_units=surplus.get(f["id"], 0))
                                                   for f in fs if keep is None or f["id"] in keep],
                                       links=[dict(src=t["src"], dst=t["dst"], medicine_name=t["medicine_name"], qty=t["qty"]) for t in links]))
        if (m, path) == ("GET", "/api/ai"):
            try: lim = max(1, min(int(q.get("limit", 4)), 25))
            except ValueError: raise HttpErr(422, "Invalid limit.")
            return self.send(200, build_ai(scope(recs(), fac), q.get("category", "all"), lim))
        if (m, path) == ("GET", "/api/report"):
            kind = q.get("kind", "")
            if kind == "evaluation":
                if "ev" not in _cache: _cache["ev"] = evaluate()
                evaluation = _cache["ev"]
                rows = [{"metric": k, "value": v} for k, v in evaluation.items() if not isinstance(v, dict)]
                rows += [{"metric": "stockout_" + k, "value": v} for k, v in evaluation["stockout"].items()]
                baseline = evaluation.get("operational_8_week_mean")
                if baseline:
                    rows += [{"metric": "operational_8_week_mean_" + k, "value": v}
                             for k, v in baseline.items() if not isinstance(v, dict)]
                    rows += [{"metric": "operational_8_week_mean_stockout_" + k, "value": v}
                             for k, v in baseline["stockout"].items()]
                data = csv_bytes(rows, ["metric", "value"])
            elif kind in REPORTS:
                key, cols = REPORTS[kind]; data = csv_bytes(scope(recs(), fac)[key][:5000], cols)
            else: raise HttpErr(422, "Unknown report.")
            with conn() as c: audit(c, user["id"], "report_exported", {"kind": kind})
            return self.send(200, data, "text/csv; charset=utf-8", extra=[("Content-Disposition", f'attachment; filename="crysislysis-{kind}.csv"')])
        if (m, path) == ("GET", "/api/evaluation"):
            if "ev" not in _cache: _cache["ev"] = evaluate()
            return self.send(200, _cache["ev"])
        if (m, path) == ("GET", "/api/metrics"):
            if role != "admin": raise HttpErr(403, "Not permitted.")
            import resource; return self.send(200, dict(STATS, max_rss_mb=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)))
        if (m, path) == ("GET", "/api/inventory"):
            f = fac
            if q.get("facility_id") not in (None, ""):
                try: want = int(q["facility_id"])
                except ValueError: raise HttpErr(422, "Invalid facility.")
                if fac is not None and want != fac: raise HttpErr(403, "You can only view your own facility.")
                f = want
            term = q.get("q", "")[:40]
            try: page = max(0, min(int(q.get("page", 0)), 10000))
            except ValueError: raise HttpErr(422, "Invalid page.")
            sql = "SELECT i.id,i.facility_id,f.name facility_name,md.name medicine_name,i.qty,i.expiry,i.safety,i.rate FROM inventory i JOIN medicines md ON md.id=i.medicine_id JOIN facilities f ON f.id=i.facility_id WHERE md.name LIKE ? ESCAPE '\\'"
            args = ["%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"]
            if f is not None: sql += " AND i.facility_id=?"; args.append(f)
            with conn() as c: rows = [dict(x) for x in c.execute(sql + " ORDER BY i.id LIMIT 26 OFFSET ?", args + [page * 25])]
            return self.send(200, {"items": rows[:25], "page": page, "has_more": len(rows) > 25})
        if m == "PATCH" and path.startswith("/api/inventory/"):
            if role == "researcher": raise HttpErr(403, "Read-only account.")
            try: iid = int(path.rsplit("/", 1)[1])
            except ValueError: raise HttpErr(404, "Not found.")
            qty = need_int(body, "qty", 0, 10**6)
            with conn() as c:
                c.execute("BEGIN IMMEDIATE")
                try:
                    r = c.execute("SELECT * FROM inventory WHERE id=?", (iid,)).fetchone()
                    if not r or (fac is not None and r["facility_id"] != fac): raise HttpErr(404, "Record not found.")
                    c.execute("UPDATE inventory SET qty=? WHERE id=?", (qty, iid))
                    audit(c, user["id"], "inventory_update", {"id": iid, "old": r["qty"], "new": qty})
                    c.execute("COMMIT")
                except BaseException:
                    if c.in_transaction: c.execute("ROLLBACK")
                    raise
            VER[0] += 1; return self.send(200, {"id": iid, "qty": qty})
        transfer_response = self.transfer_route(m, path, body, user, role, fac)
        if transfer_response is not None:
            status, payload = transfer_response
            return self.send(status, payload)
        raise HttpErr(404, "Not found.")

class RequestTimeoutHTTPServer(ThreadingHTTPServer):
    request_timeout = 10
    def get_request(self):
        request, client_address = super().get_request()
        request.settimeout(self.request_timeout)
        return request, client_address

def serve(port=8000, host="127.0.0.1"):
    initialize_database()
    srv = RequestTimeoutHTTPServer((host, port), H); srv.daemon_threads = True; return srv

if __name__ == "__main__":
    if not os.path.exists(os.environ.get("MS_DB", os.path.join(HERE, "medsupply.db"))):
        print("Seeded synthetic data. Demo password for admin/researcher/manager1/manager2:", seed())
    port = int(os.environ.get("PORT", 8000))
    print(f"\nCrysisLysis is running. Open http://127.0.0.1:{port} in your browser. Press Ctrl+C to stop.", flush=True)
    serve(port).serve_forever()
