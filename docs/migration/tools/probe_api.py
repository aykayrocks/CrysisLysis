"""Starts the backend on a temporary seeded database, probes every route and writes docs/migration/API_CONTRACT.md
from the responses actually observed. Re-run after the migration to detect any contract drift."""
import json, os, re, subprocess, sys, tempfile, urllib.request, urllib.error
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
PORT = 8791
env = dict(os.environ, MS_DB=os.path.join(tempfile.mkdtemp(), "p.db"), PORT=str(PORT), MS_RATE="100000"); env.pop("MS_ACCESS", None); env.pop("MS_PROD", None)
proc = subprocess.Popen([sys.executable, "medsupply.py"], cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True); pw = None
for line in proc.stdout:
    m = re.search(r"Demo password[^:]*: (\S+)", line); pw = m.group(1) if m else pw
    if "is running" in line: break

def call(method, path, body=None, cookie=None, hdr=True, raw=None):
    h = {"Content-Type": "application/json"}
    if hdr: h["X-Requested-With"] = "ms"
    if cookie: h["Cookie"] = cookie
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    try: r = urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", data=data, method=method, headers=h))
    except urllib.error.HTTPError as e: r = e
    b = r.read()
    try: j = json.loads(b)
    except ValueError: j = b.decode(errors="replace")
    return r.status, r.headers, j
def shape(v):
    if isinstance(v, dict): return {k: shape(x) for k, x in v.items()}
    if isinstance(v, list): return [shape(v[0])] if v else []
    return "null" if v is None else type(v).__name__
ck = lambda h: h["Set-Cookie"].split(";")[0]
redact = lambda s: re.sub(r"sid=[^;]+", "sid=<token>", s)
def login(u): s, h, j = call("POST", "/api/login", {"username": u, "password": pw}); assert s == 200, (u, s, j); return ck(h), j

s, h, visitor = call("GET", "/api/session"); vck, cookie_attrs, visitor_headers = ck(h), redact(h["Set-Cookie"]), h
(ack, admin_j), (mck, _), (rck, _) = login("admin"), login("manager1"), login("researcher")
samples = []
def sample(label, method, path, body=None, cookie=ack):
    s, h, j = call(method, path, body, cookie); samples.append((label, method, path, s, shape(j) if not isinstance(j, str) else j.splitlines()[0][:100])); return j
samples.append(("session (visitor)", "GET", "/api/session", 200, shape(visitor))); samples.append(("login", "POST", "/api/login", 200, shape(admin_j)))
sample("me", "GET", "/api/me"); sample("recommendations: summary only", "GET", "/api/recommendations")
risks = sample("recommendations: risks", "GET", "/api/recommendations?section=risks&limit=1")
sample("recommendations: transfers", "GET", "/api/recommendations?section=transfers&limit=1")
sample("recommendations: procurement", "GET", "/api/recommendations?section=procurement&limit=1")
sample("recommendations: expiring", "GET", "/api/recommendations?section=expiring&limit=1")
sample("ai: all categories", "GET", "/api/ai?limit=1"); sample("ai: one category", "GET", "/api/ai?category=transfer&limit=1")
r0 = risks["items"][0]; sample("forecast", "GET", f"/api/forecast?facility={r0['facility']}&medicine={r0['medicine']}")
sample("map", "GET", "/api/map"); sample("example (worked example A/B/C)", "GET", "/api/example"); sample("evaluation", "GET", "/api/evaluation"); sample("metrics (admin)", "GET", "/api/metrics")
inv = sample("inventory", "GET", "/api/inventory?page=0"); it = inv["items"][0]; sample("inventory update", "PATCH", f"/api/inventory/{it['id']}", {"qty": it["qty"]})
t = call("GET", "/api/recommendations?section=transfers&limit=1", cookie=ack)[2]["items"][0]
sample("transfer propose", "POST", "/api/transfers", {"src": t["src"], "dst": t["dst"], "medicine": t["medicine"], "qty": t["qty"]})
tr = sample("transfers list", "GET", "/api/transfers"); sample("transfer approve", "POST", f"/api/transfers/{tr[0]['id']}/approve", {})
sample("audit (admin)", "GET", "/api/audit"); sample("signup", "POST", "/api/signup", {"username": "probe_user", "password": "probe-pass-12345"}, cookie=None)
s, h, csvj = call("GET", "/api/report?kind=stockout", cookie=ack); csv_info = f"{s} {h['Content-Type']} | {h['Content-Disposition']} | header row: {csvj.splitlines()[0]}"
sample("logout", "POST", "/api/logout", cookie=vck)
obs = []
def o(desc, *a, **k):
    s, h, j = call(*a, **k); obs.append((desc, s, j.get("error", "") if isinstance(j, dict) else "")); return j
oa = lambda desc, *a, **k: o(desc, *a, **{'cookie': ack, **k})   # same as o() but signed in as admin
o("Protected route without a session", "GET", "/api/recommendations"); o("Unknown API path without a session", "GET", "/api/nope")
o("Write without the X-Requested-With header", "POST", "/api/logout", cookie=ack, hdr=False); o("OPTIONS request (no CORS support)", "OPTIONS", "/api/session")
o("Malformed JSON body", "POST", "/api/login", raw=b"{nope"); o("JSON body that is not an object", "POST", "/api/login", raw=b"[1]"); o("Body larger than 4096 bytes", "POST", "/api/login", raw=b'{"a":"' + b"x" * 5000 + b'"}')
o("Wrong password", "POST", "/api/login", {"username": "admin", "password": "wrong"}); o("Sign-up with an invalid username", "POST", "/api/signup", {"username": "Bad Name", "password": "long-enough-pass"})
rt = o("Sign-up that asks for the admin role (role is ignored)", "POST", "/api/signup", {"username": "role_try", "password": "long-enough-pass", "role": "admin"})
o("Researcher edits inventory", "PATCH", f"/api/inventory/{it['id']}", {"qty": 1}, cookie=rck); oa("Negative quantity", "PATCH", f"/api/inventory/{it['id']}", {"qty": -1})
oa("Unknown recommendations section", "GET", "/api/recommendations?section=x"); o("Manager reads another facility's inventory", "GET", "/api/inventory?facility_id=2", cookie=mck)
o("Manager requests another facility's forecast", "GET", f"/api/forecast?facility=2&medicine={r0['medicine']}", cookie=mck)
other = call("GET", "/api/inventory?facility_id=2", cookie=ack)[2]["items"][0]["id"]; o("Manager edits another facility's inventory", "PATCH", f"/api/inventory/{other}", {"qty": 1}, cookie=mck)
o("Researcher reads the audit log", "GET", "/api/audit", cookie=rck); oa("Admin tries to modify the audit log (PATCH)", "PATCH", "/api/audit", {}); oa("Admin tries to delete the audit log (DELETE)", "DELETE", "/api/audit", {})
o("Researcher proposes a transfer", "POST", "/api/transfers", {"src": t["src"], "dst": t["dst"], "medicine": t["medicine"], "qty": 1}, cookie=rck)
oa("Transfer quantity beyond the recommendation", "POST", "/api/transfers", {"src": t["src"], "dst": t["dst"], "medicine": t["medicine"], "qty": 10**6}); oa("Approve a transfer that does not exist", "POST", "/api/transfers/999999/approve", {})
o("Static path traversal", "GET", "/static/../medsupply.py"); o("Unknown non-API path", "GET", "/nope")
H = lambda k: visitor_headers.get(k, "(absent)")
def block(x): return "```json\n" + json.dumps(x, indent=1) + "\n```"
out = ["# API contract (observed)", "", "Generated by `docs/migration/tools/probe_api.py` from a live backend on a temporary seeded database. Shapes show field names and JSON types, taken from real responses. The backend is the source of truth; the React frontend must not require changes to anything below.", "",
"## Cross-cutting behaviour", "",
f"- **Session cookie:** `{cookie_attrs}`. `Secure` is added when `MS_PROD=1`. The session store is in memory (lost on restart), lifetime 3600 s, capped at 10,000 sessions.",
"- **CSRF defence:** every non-GET request must send `X-Requested-With: ms`, otherwise 403. Combined with `SameSite=Strict`. There are no CORS headers, so the API is same-origin only (OPTIONS returns 405).",
"- **Request bodies:** JSON object only, at most 4096 bytes (413 above that, 400 for malformed JSON).",
"- **Rate limits (per client address):** global 1200 requests/minute (`MS_RATE`); login 5/minute per address and username plus 30/minute per address; sign-up 5/hour; visitor-session minting 30/minute. All return 429.",
"- **Errors:** `{\"error\": \"message\"}` with a meaningful status. 500 returns a generic message with no internals.",
"- **Access modes (`MS_ACCESS`):** `readonly` (default) - `GET /api/session` mints a read-only researcher session flagged `visitor: true`; `open` - mints an administrator session (local demos only); `signin` - returns 401 until the user logs in.",
"- **Roles:** `admin` (everything), `manager` (own facility only: reads, inventory edits, proposes transfers into it, approves transfers out of it), `researcher` (read-only). Self-service sign-up always creates `researcher`.",
f"- **Security headers observed on API responses:** Content-Security-Policy `{H('Content-Security-Policy')}`; X-Content-Type-Options `{H('X-Content-Type-Options')}`; Referrer-Policy `{H('Referrer-Policy')}`; X-Frame-Options `{H('X-Frame-Options')}`; Cache-Control `{H('Cache-Control')}`; Access-Control-Allow-Origin `{H('Access-Control-Allow-Origin')}`. Strict-Transport-Security is added when `MS_PROD=1`.",
"- **Static serving:** `GET /` returns `index.html`; `GET /static/<path>` returns files from `static/` (path traversal returns 404). Nothing is rendered server-side.", "",
"## Endpoint reference", "", "| Method and path | Who | Request | Notable errors |", "|---|---|---|---|",
"| POST `/api/login` | anyone | body `{username, password}` | 401 wrong credentials, 429 |", "| POST `/api/signup` | anyone | body `{username: [a-z0-9_]{3,32}, password >= 10 chars}` | 422, 409 taken, 429 |",
"| GET `/api/session` | anyone | none | 401 in `signin` mode, 429 |", "| GET `/api/me` | signed in | none | 401 |", "| POST `/api/logout` | signed in | `{}` | 401, 403 without header |",
"| GET `/api/recommendations` | signed in | query `section` (risks, expiring, transfers, procurement; omit for summary only), `page`, `limit` (max 25), `q` (name search, 40 chars), `facility` (admin and researcher only; managers are forced to their own) | 422 |",
"| GET `/api/ai` | signed in | query `category` (stockout, transfer, procurement, expiry, all), `limit` (max 25) | 422 |", "| GET `/api/forecast` | signed in | query `facility`, `medicine` (integers) | 422, 403 manager other facility, 404 |",
"| GET `/api/map` | signed in | none (managers receive only their facility and its transfer partners) | |", "| GET `/api/example` | signed in | none; the Facility A/B/C and Medicine X/Y/Z scenario | |",
"| GET `/api/evaluation` | signed in | none; forecast and stockout evaluation on the hold-out period | |", "| GET `/api/metrics` | admin | none; cache and timing counters | 403 |",
"| GET `/api/inventory` | signed in | query `q`, `page`, `facility_id` | 403 manager other facility, 422 |", "| PATCH `/api/inventory/{id}` | admin, manager (own facility) | body `{qty: integer 0..1000000}` | 403 researcher, 404 other facility, 422 |",
"| GET `/api/transfers` | signed in | none (managers see their own) | |", "| POST `/api/transfers` | admin, manager (destination facility) | body `{src, dst, medicine, qty}`; must match a current recommendation | 403, 409 duplicate, 422 unsupported |",
"| POST `/api/transfers/{id}/approve` | admin, manager (source facility) | `{}` | 403, 404, 409 already processed, 422 stock changed |", "| GET `/api/report` | signed in | query `kind` (stockout, redistribution, expiry, procurement, evaluation); returns CSV | 422 |",
"| GET `/api/audit` | admin | none; newest 100 entries | 403; PATCH, PUT, DELETE, POST return 405 |", "",
"## Observed response shapes", ""]
for label, m, p, s, sh in samples: out += [f"### {label}", f"`{m} {p}` returned **{s}**", block(sh), ""]
out += ["### report (CSV)", f"`GET /api/report?kind=stockout` returned {csv_info}", "", "## Observed edge-case behaviour", "", "| Situation | Status | Error message |", "|---|---|---|"]
out += [f"| {d} | {s} | {e} |" for d, s, e in obs]
out += ["", f"The sign-up that requested `admin` produced the role `{rt.get('role')}`.", "", "Rate-limit behaviour (429) is covered by the automated test `test_s99_rate_limit` rather than probed here."]
open(os.path.join(ROOT, "docs", "migration", "API_CONTRACT.md"), "w").write("\n".join(out) + "\n"); proc.terminate(); print("contract written;", len(samples), "response shapes;", len(obs), "edge cases")
