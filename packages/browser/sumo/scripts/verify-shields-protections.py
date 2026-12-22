#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-shields-protections.py — each Shields protection switch changes only its own behavior
(the test build, headless).

A local page (127.0.0.1) loads three ad URLs EasyList blocks by path (example.com/banner_ads/...,
as in verify-shields-site.py), draws a canvas, and holds a third-party frame (localhost) that tries
to set and read a SameSite=None cookie. http://httpbin.org/ shows the HTTPS upgrade (a site that
does not ask for HTTPS itself). Measured each time: blocked count, canvas hash, third-party cookie, upgrade.
  0. defaults: 3 blocked, canvas farbled, third-party cookie blocked, http upgraded to https
  1-4. one protection off for its site (Shields.setSiteProtection, what the panel and the agent
     tools use): only that measure changes; on again: back
  5. Settings defaults: with sumo.shields.fingerprinting off in the profile the site reports it off
     and its canvas is the real one
Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/shields-protections"
LOG = sumo_cdp.LOGS + "/verify-shields-protections.log"
# A site that does not ask for HTTPS itself: no HSTS and no HTTPS DNS record
# (example.com has one, and Chromium follows it like HSTS, whatever Shields say).
HTTP_SITE = "http://httpbin.org/"
PAGE = """<!doctype html><title>Sumo Shields protections test</title>
<script>
window.results = {};
addEventListener('message', e => { if (e.data && e.data.sumo) results[e.data.sumo] = e.data.ok; });
</script>
<img src="https://example.com/banner_ads/sumo-test-1.png">
<img src="https://example.com/banner_ads/sumo-test-2.gif">
<img src="https://example.com/banner_ads/sumo-test-3.jpg">
<iframe id="third"></iframe>
<script>  // a new cookie name on every load
document.getElementById('third').src = 'http://localhost:PORT/cookie.html#' + Date.now();
</script>"""
COOKIE = """<!doctype html><script>
const name = 'sumo3p' + location.hash.slice(1);
document.cookie = name + '=1; SameSite=None; Secure; path=/';
parent.postMessage({sumo: 'cookie', ok: document.cookie.includes(name + '=1')}, '*');
</script>"""
CANVAS_JS = r"""(async () => {
  const c = document.createElement('canvas'); c.width = 200; c.height = 50;
  const x = c.getContext('2d'); x.fillStyle = '#f60'; x.fillRect(5, 5, 90, 30);
  x.fillStyle = '#069'; x.font = '16px Arial'; x.fillText('Sumo protections', 4, 40);
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(c.toDataURL()));
  return [...new Uint8Array(d)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
})()"""

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def page_target(port, prefix):
    for t in sumo_cdp.targets(port):
        if t.get("type") == "page" and t["url"].startswith(prefix):
            return t
    return None


def measure(b, pg, port, url):
    """Load the test page fresh (a new cookie name) and read every measure."""
    sumo_cdp.navigate(pg, url, settle=6)
    t = page_target(port, url.split("/index")[0])
    status = b.call("Shields.getStatus", {"targetId": t["id"]})["status"] if t else {}
    cookie = sumo_cdp.evaluate(pg, "window.results ? window.results.cookie : null")
    canvas = sumo_cdp.evaluate(pg, CANVAS_JS)
    sumo_cdp.navigate(pg, HTTP_SITE, settle=6)
    final = sumo_cdp.evaluate(pg, "location.href") or ""
    return {"blocked": status.get("blockedCount"), "canvas": canvas, "cookie3p": cookie,
            "https": final.startswith("https://"), "protections": status.get("protections")}


def setp(b, url, protection, on):
    b.call("Shields.setSiteProtection",
           {"url": url, "protection": protection, "enabled": on})


def main():
    site_dir = tempfile.mkdtemp(prefix="shields-protections-")
    srv, http_port = sumo_cdp.serve(site_dir)
    with open(os.path.join(site_dir, "index.html"), "w") as f:
        f.write(PAGE.replace("PORT", str(http_port)))
    with open(os.path.join(site_dir, "cookie.html"), "w") as f:
        f.write(COOKIE)
    url = f"http://127.0.0.1:{http_port}/index.html"
    sumo_cdp.fresh_profile(PROFILE)
    port = sumo_cdp.free_port(9490)
    proc = None
    try:
        sumo_cdp.kill_test_chrome()
        proc = sumo_cdp.launch(PROFILE, port, first_run=False, log_file=LOG)
        b = sumo_cdp.browser(port)
        time.sleep(5)
        pg = sumo_cdp.page(port)
        base = measure(b, pg, port, url)
        print("INFO defaults " + json.dumps(base), flush=True)
        check("0 defaults: 3 blocked, third-party cookie blocked, upgraded",
              base["blocked"] == 3 and base["cookie3p"] is False and base["https"]
              and base["canvas"] is not None, json.dumps(base))
        check("0 status lists the four protections on",
              base["protections"] == {"ads": True, "fingerprinting": True, "cookies": True,
                                      "https": True}, json.dumps(base["protections"]))

        cases = [("ads", url, "blocked", 0), ("cookies", url, "cookie3p", True),
                 ("https", HTTP_SITE, "https", False)]
        for protection, site, key, want in cases:
            setp(b, site, protection, False)
            m = measure(b, pg, port, url)
            others = {k: v for k, v in m.items() if k not in (key, "protections")}
            rest = {k: v for k, v in base.items() if k not in (key, "protections")}
            check(f"{protection} off: only its own measure changes",
                  m[key] == want and others == rest, json.dumps(m))
            setp(b, site, protection, True)
            m = measure(b, pg, port, url)
            check(f"{protection} on again: as before", m[key] == base[key], json.dumps(m))

        setp(b, url, "fingerprinting", False)
        m = measure(b, pg, port, url)
        real = m["canvas"]
        others = {k: v for k, v in m.items() if k not in ("canvas", "protections")}
        rest = {k: v for k, v in base.items() if k not in ("canvas", "protections")}
        check("fingerprinting off: only the canvas changes",
              real not in (None, base["canvas"]) and others == rest, json.dumps(m))
        setp(b, url, "fingerprinting", True)
        m = measure(b, pg, port, url)
        check("fingerprinting on again: as before", m["canvas"] == base["canvas"], json.dumps(m))
        pg.close()

        sumo_cdp.close_browser(port, proc)
        prefs_path = PROFILE + "/Default/Preferences"
        with open(prefs_path) as f:
            prefs = json.load(f)
        prefs.setdefault("sumo", {}).setdefault("shields", {})["fingerprinting"] = False
        with open(prefs_path, "w") as f:
            json.dump(prefs, f)
        port = sumo_cdp.free_port(port + 1)
        proc = sumo_cdp.launch(PROFILE, port, first_run=False, log_file=LOG)
        b = sumo_cdp.browser(port)
        time.sleep(5)
        pg = sumo_cdp.page(port)
        s = b.call("Shields.getStatus", {"url": url})["status"]
        sumo_cdp.navigate(pg, url, settle=4)
        canvas = sumo_cdp.evaluate(pg, CANVAS_JS)
        check("5 Settings default off: the site reports it off, real canvas",
              s["protections"]["fingerprinting"] is False and canvas == real,
              f"{json.dumps(s['protections'])} canvas={canvas} real={real}")
        pg.close()
    except Exception as e:  # report, don't hang
        check("run", False, repr(e))
    finally:
        if proc:
            sumo_cdp.close_browser(port, proc)
        srv.shutdown()
    print(f"\n{'FAIL' if failures else 'PASS'}: Shields protections ({len(failures)} failure(s))")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
