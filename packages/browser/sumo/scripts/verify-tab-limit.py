#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-tab-limit.py — automation may open 5 tabs every 10 seconds (an
AI loop opened 100 tabs and nearly ran the PC out of memory); a person's tabs are
never limited; the Settings > Advanced switch turns the limit off.

Test build, headless, own profile, about:blank pages only (8 in the first run, 7 in the second):
  1. five Target.createTarget calls in a row pass, the sixth is refused with the reason
  2. /json/new and Browser.createTab are refused in the same window
  3. links a page opens in new tabs (a person's path) still open while automation is refused
  4. after the 10 s window, automation opens a tab again
  5. with sumo.automation_tab_limit_enabled = false in Local State, six in a row pass

Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/tab-limit"
BURST = 5
REFUSAL = "Sumo blocked this new tab"
LINK_PAGE = ("data:text/html,<a id=l href='about:blank' target='_blank' "
             "style='display:block;width:300px;height:100px'>new tab</a>")

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def create(b):
    """One Target.createTarget; returns None on success, else the error text."""
    try:
        b.call("Target.createTarget", {"url": "about:blank", "background": True})
        return None
    except RuntimeError as e:
        return str(e)


def json_new(port):
    req = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?about:blank", method="PUT")
    try:
        with urllib.request.urlopen(req, timeout=10):
            return None
    except urllib.error.HTTPError as e:
        return e.read().decode(errors="replace")


def page_count(b):
    return sum(1 for t in b.call("Target.getTargets")["targetInfos"] if t["type"] == "page")


def start(local_state=None):
    sumo_cdp.kill_test_chrome()
    sumo_cdp.fresh_profile(PROFILE, local_state=local_state)
    port = sumo_cdp.free_port(9620)
    proc = sumo_cdp.launch(PROFILE, port, first_run=False)
    b = sumo_cdp.browser(port)
    time.sleep(12)  # startup tabs (if any) leave the 10 s window
    return port, proc, b


def click_link(pg):
    for kind in ("mousePressed", "mouseReleased"):
        pg.call("Input.dispatchMouseEvent",
                {"type": kind, "x": 50, "y": 30, "button": "left", "clickCount": 1})


def limited_run():
    port, proc, b = start()
    try:
        results = [create(b) for _ in range(BURST + 1)]
        passed = [r is None for r in results]
        check("five automation opens in a row pass", all(passed[:BURST]), str(results[:BURST]))
        sixth = results[BURST] or ""
        check("the sixth is refused with the reason", REFUSAL in sixth, sixth[:200])

        body = json_new(port) or ""
        check("/json/new is refused in the same window", "5 tabs every 10 seconds" in body,
              body[:160])
        try:
            b.call("Browser.createTab", {"url": "about:blank", "background": True})
            tab_err = ""
        except RuntimeError as e:
            tab_err = str(e)
        check("Browser.createTab is refused in the same window", REFUSAL in tab_err, tab_err[:160])

        # A person's path: a link the page opens in a new tab is never limited.
        pg = sumo_cdp.page(port)
        sumo_cdp.navigate(pg, LINK_PAGE, settle=2)
        before = page_count(b)
        click_link(pg)
        time.sleep(2)
        check("a link opened in a new tab still opens while automation is refused",
              page_count(b) == before + 1, f"{before} -> {page_count(b)} pages")
        pg.close()

        time.sleep(11)
        again = create(b)
        check("automation opens again after the 10 s window", again is None, str(again))
    finally:
        b.close()
        sumo_cdp.close_browser(port, proc)


def switched_off_run():
    port, proc, b = start(local_state={"sumo": {"automation_tab_limit_enabled": False}})
    try:
        results = [create(b) for _ in range(BURST + 1)]
        check("switch off: six automation opens in a row pass", all(r is None for r in results),
              str([r for r in results if r][:1]))
    finally:
        b.close()
        sumo_cdp.close_browser(port, proc)


def main():
    try:
        limited_run()
        switched_off_run()
    except Exception as e:  # a harness failure is a FAIL, never a silent pass
        check("harness", False, repr(e)[:300])
    print(f"{'PASS' if not failures else 'FAIL'} tab limit: {len(failures)} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
