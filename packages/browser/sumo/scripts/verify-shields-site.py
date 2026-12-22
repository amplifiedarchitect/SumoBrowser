#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-shields-site.py — Shields per site, end to end on the test build (headless).

A local test page loads three ad URLs that EasyList blocks by path
(example.com/banner_ads/...: IANA's example domain, never an ad network or Google).
Through the Shields CDP domain (what the agent tools use):
  1. Shields on: the tab's blocked count is 3, the site follows the global switch
  2. setSiteEnabled(false): the page reloads with nothing blocked; the site has its own setting
  3. remembered: after a browser restart on the same profile the site is still off
  4. setSiteEnabled(true): back to the global switch (the site setting is removed)
Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/shields-site"
LOG = sumo_cdp.LOGS + "/verify-shields-site.log"
PAGE = """<!doctype html><title>Sumo Shields site test</title>
<img src="https://example.com/banner_ads/sumo-test-1.png">
<img src="https://example.com/banner_ads/sumo-test-2.gif">
<img src="https://example.com/banner_ads/sumo-test-3.jpg">
<p>Shields test page</p>"""

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def page_target(port):
    for t in sumo_cdp.targets(port):
        if t.get("type") == "page" and t["url"].startswith("http://127.0.0.1"):
            return t
    return None


def open_page(port, url):
    """Load url in the first tab. (A URL on the command line is not loaded at
    startup by this build, so tests navigate over CDP.)"""
    pg = sumo_cdp.page(port)
    sumo_cdp.navigate(pg, url, settle=6)
    pg.close()
    return page_target(port)


def status(b, **params):
    return b.call("Shields.getStatus", params)["status"]


def main():
    site_dir = tempfile.mkdtemp(prefix="shields-site-")
    with open(os.path.join(site_dir, "index.html"), "w") as f:
        f.write(PAGE)
    srv, http_port = sumo_cdp.serve(site_dir)
    url = f"http://127.0.0.1:{http_port}/index.html"
    sumo_cdp.fresh_profile(PROFILE)
    port = sumo_cdp.free_port(9460)
    proc = None
    try:
        sumo_cdp.kill_test_chrome()
        proc = sumo_cdp.launch(PROFILE, port, first_run=False, log_file=LOG)
        b = sumo_cdp.browser(port)
        time.sleep(5)  # engine build
        t = open_page(port, url)
        check("test page open", t is not None, url)
        if t is None:
            return
        s = status(b, targetId=t["id"])
        check("1 Shields on, 3 blocked", s["enabled"] and s.get("blockedCount") == 3,
              json.dumps(s))
        check("1 site follows the global switch", not s["siteOverride"] and s["host"] == "127.0.0.1")

        s = b.call("Shields.setSiteEnabled", {"targetId": t["id"], "enabled": False})["status"]
        check("2 set off", not s["enabled"] and s["siteOverride"], json.dumps(s))
        time.sleep(5)  # reload
        s = status(b, targetId=t["id"])
        check("2 after reload nothing blocked", s.get("blockedCount") == 0, json.dumps(s))

        sumo_cdp.close_browser(port, proc)
        port = sumo_cdp.free_port(port + 1)
        proc = sumo_cdp.launch(PROFILE, port, first_run=False, log_file=LOG)
        b = sumo_cdp.browser(port)
        time.sleep(5)
        s = status(b, url=url)
        check("3 remembered after restart", not s["enabled"] and s["siteOverride"], json.dumps(s))
        t = open_page(port, url)
        s = status(b, targetId=t["id"]) if t else {}
        check("3 page loads unblocked", s.get("blockedCount") == 0, json.dumps(s))

        s = b.call("Shields.setSiteEnabled", {"url": url, "enabled": True})["status"]
        check("4 back on, follows the global switch", s["enabled"] and not s["siteOverride"],
              json.dumps(s))
        if t:
            b.call("Shields.setSiteEnabled", {"targetId": t["id"], "enabled": True})
            time.sleep(5)
            s = status(b, targetId=t["id"])
            check("4 blocks again", s.get("blockedCount") == 3, json.dumps(s))
    except Exception as e:  # report, don't hang
        check("run", False, repr(e))
    finally:
        if proc:
            sumo_cdp.close_browser(port, proc)
        srv.shutdown()
    print(f"\n{'FAIL' if failures else 'PASS'}: Shields per site ({len(failures)} failure(s))")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
