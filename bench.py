"""Benchmark on the full synthetic dataset (500 facilities, 100 medicines, 104 weeks)."""
import os, time, json, tempfile, threading, urllib.request, resource, statistics as st
from concurrent.futures import ThreadPoolExecutor
os.environ["MS_DB"] = os.path.join(tempfile.mkdtemp(), "b.db"); os.environ["MS_RATE"] = "10**9".replace("10**9", "1000000")
import medsupply as ms
t = time.time(); pw = ms.seed(password="bench-pass"); seed_s = time.time() - t
with ms.conn() as c: rows = c.execute("SELECT COUNT(*) FROM consumption").fetchone()[0]
srv = ms.serve(0); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
def req(path, ck=None, body=None):
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=json.dumps(body).encode() if body else None, method="POST" if body else "GET",
                               headers={"X-Requested-With": "ms", "Content-Type": "application/json", **({"Cookie": ck} if ck else {})})
    t = time.perf_counter()
    try:
        x = urllib.request.urlopen(r); x.read(); return (time.perf_counter() - t) * 1000, x.headers, 0
    except Exception: return (time.perf_counter() - t) * 1000, None, 1
ck = req("/api/login", body={"username": "admin", "password": "bench-pass"})[1]["Set-Cookie"].split(";")[0]
def p95(v): v = sorted(v); return round(v[int(.95 * len(v)) - 1], 1)
cold = req("/api/recommendations", ck)[0]
t = time.perf_counter(); ev = req("/api/evaluation", ck)[0]
cached = [req("/api/recommendations", ck)[0] for _ in range(200)]
def load(path, n=400, workers=16):
    t = time.perf_counter()
    with ThreadPoolExecutor(workers) as ex: res = list(ex.map(lambda i: req(path.format(i % 100), ck), range(n)))
    el = time.perf_counter() - t; l = [r[0] for r in res]
    return dict(avg_ms=round(st.mean(l), 1), p95_ms=p95(l), rps=round(n / el), errors=sum(r[2] for r in res))
out = dict(consumption_rows=rows, seed_seconds=round(seed_s, 1), recommendations_cold_ms=round(cold, 1), evaluation_first_ms=round(ev, 1),
           cached_p95_ms=p95(cached), engine_compute_ms=ms.STATS["last_ms"],
           inventory_search_16_concurrent=load("/api/inventory?q=Medicine%20{:03d}"), cached_recs_16_concurrent=load("/api/recommendations"),
           index_page_ms=round(req("/", ck)[0], 1), max_rss_mb=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024), ai_calls=ms.STATS["ai_calls"], ai_cost_usd=0)
print(json.dumps(out, indent=1))
