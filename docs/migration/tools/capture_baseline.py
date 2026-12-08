"""Captures baseline screenshots of the vanilla frontend (every module, key interactions, mobile). Needs Playwright for Python."""
import os, re, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..")); S = os.path.join(ROOT, "docs", "baseline", "screenshots"); PORT = 8792; URL = f"http://127.0.0.1:{PORT}/"
env = dict(os.environ, MS_DB=os.path.join(tempfile.mkdtemp(), "c.db"), PORT=str(PORT), MS_RATE="100000"); env.pop("MS_ACCESS", None)
proc = subprocess.Popen([sys.executable, "medsupply.py"], cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True); pw = None
for line in proc.stdout:
    m = re.search(r"Demo password[^:]*: (\S+)", line); pw = m.group(1) if m else pw
    if "is running" in line: break
shots = []
with sync_playwright() as p:
    b = p.chromium.launch(); d = b.new_page(viewport={"width": 1440, "height": 900}); errs = []
    d.on("pageerror", lambda e: errs.append(str(e))); d.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    def shot(page, name, full=False): page.screenshot(path=os.path.join(S, name + ".png"), full_page=full); shots.append(name)
    d.goto(URL); d.wait_for_selector("#dashboard .metric"); d.wait_for_timeout(1500); shot(d, "01-overview-hero")
    d.evaluate("document.querySelector('#dashboard').scrollIntoView()"); d.wait_for_timeout(2200); shot(d, "02-overview-dashboard")
    d.evaluate("window.scrollBy(0,900)"); d.wait_for_timeout(1500); shot(d, "03-overview-lower")
    for i, k in enumerate(("predictions", "recommendations", "redistribution", "procurement", "expiry", "inventory", "reports", "settings"), 4):
        d.goto(URL + f"#/{k}"); d.wait_for_selector("h1"); d.wait_for_timeout(1800); shot(d, f"{i:02d}-{k}", full=True)
    d.goto(URL + "#/recommendations"); d.wait_for_selector(".rec"); d.click(".rec button:has-text('View details')"); d.wait_for_timeout(500); shot(d, "12-recommendation-expanded")
    d.click("#auth button:has-text('Sign In')"); d.wait_for_selector("dialog[open]"); shot(d, "13-sign-in-dialog")
    d.fill("#au", "admin"); d.fill("#ap", pw); d.click("dialog button[type=submit]"); d.wait_for_timeout(1500)
    d.click(".tab:has-text('Redistribution')"); d.wait_for_timeout(800); d.click(".rec button:has-text('Review plan')"); d.wait_for_selector("dialog[open] .plan"); d.wait_for_timeout(400); shot(d, "14-transfer-plan-dialog-admin")
    d.keyboard.press("Escape"); d.click("#collapse"); d.wait_for_timeout(500); shot(d, "15-sidebar-collapsed")
    m = b.new_page(viewport={"width": 390, "height": 800}); m.goto(URL); m.wait_for_selector("#dashboard .metric"); m.wait_for_timeout(1200); shot(m, "16-mobile-overview")
    m.click("#menu"); m.wait_for_timeout(500); shot(m, "17-mobile-drawer"); m.goto(URL + "#/recommendations"); m.wait_for_selector(".rec"); m.wait_for_timeout(800); shot(m, "18-mobile-recommendations")
    print(len(shots), "screenshots; console/page errors:", errs); b.close()
proc.terminate()
