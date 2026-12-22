#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-sumo-scheme.py — sumo:// opens the chrome:// pages, and the address bar shows
them as sumo://. On the test build's real window (an invisible Windows desktop,
windows/hidden-desktop.ps1: nothing on the user's screen).

  1. a sumo:// URL opened from outside the address bar (CDP Page.navigate, as a link or
     chrome.tabs opens it) loads the chrome:// page
  2. sumo://settings typed into the address bar, then Enter, opens chrome://settings
  3. a screenshot of that window, whose address bar reads sumo://settings (INFO: look at it)

Writes PNGs to logs/sumo-scheme-shots/ and prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

SHOTS = sumo_cdp.LOGS + "/sumo-scheme-shots"
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/sumo-scheme"
HD = sumo_cdp.win_path(sumo_cdp.HERE + "/windows/hidden-desktop.ps1")
OMNIBOX = (500, 62)   # the address bar in a 1200x800 window (the app menu button is at 1168,62)

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def hd(*args):
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", HD,
                        *args], capture_output=True, text=True, timeout=90)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip()[:400])
    return [line for line in r.stdout.splitlines() if line.strip()]


def page_urls(b):
    return [t["url"] for t in b.call("Target.getTargets")["targetInfos"] if t["type"] == "page"]


def main():
    sumo_cdp.fresh_profile(PROFILE)
    port = sumo_cdp.free_port(9580)
    exe = f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}\\sumo.exe"
    args = (f"--user-data-dir={sumo_cdp.win_path(PROFILE)} --no-first-run --no-default-browser-check "
            f"--mute-audio --remote-debugging-port={port} --remote-allow-origins=* "
            f"--window-size=1200,800 --window-position=0,0 about:blank")
    try:
        sumo_cdp.kill_test_chrome()
        hd("-Action", "launch", "-Exe", exe, "-ArgList", args)
        b = sumo_cdp.browser(port)
        time.sleep(5)

        # 1. From outside the address bar.
        pg = sumo_cdp.page(port)
        sumo_cdp.navigate(pg, "sumo://version", settle=5)
        href = sumo_cdp.evaluate(pg, "location.href")
        check("1 sumo://version opened by a link loads chrome://version",
              str(href).startswith("chrome://version"), str(href))
        sumo_cdp.navigate(pg, "about:blank", settle=2)
        pg.close()

        # 2. Typed into the address bar. A click selects the address bar's text only when it gains focus there, and
        # an about:blank window starts with focus in it (the text went after "about:blank"): focus the page
        # first, as a person's click on the page would.
        hd("-Action", "click", "-X", "600", "-Y", "400")
        time.sleep(1)
        hd("-Action", "click", "-X", str(OMNIBOX[0]), "-Y", str(OMNIBOX[1]))
        time.sleep(1)
        hd("-Action", "type", "-Text", "sumo://settings", "-Enter")
        time.sleep(5)
        urls = page_urls(b)
        check("2 sumo://settings typed in the address bar opens chrome://settings",
              any(u.startswith("chrome://settings") for u in urls), json.dumps(urls))

        # 3. What the address bar shows.
        os.makedirs(SHOTS, exist_ok=True)
        for f in os.listdir(SHOTS):
            os.remove(f"{SHOTS}/{f}")
        hd("-Action", "shot", "-OutDir", sumo_cdp.win_path(SHOTS))
        print(f"INFO 3 the address bar should read sumo://settings: {SHOTS}", flush=True)
    except Exception as e:
        check("run", False, repr(e))
    finally:
        try:
            bb = sumo_cdp.browser(port)
            bb.ws.send(json.dumps({"id": 1, "method": "Browser.close"}))
            bb.close()
        except Exception:
            pass
        time.sleep(5)
        sumo_cdp.kill_test_chrome()
    print(f"\n{'FAIL' if failures else 'PASS'}: sumo:// ({len(failures)} failure(s)); shots in {SHOTS}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
