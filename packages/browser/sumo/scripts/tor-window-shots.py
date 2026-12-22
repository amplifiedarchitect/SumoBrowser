#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""tor-window-shots.py — the Tor window as a user opens it, on the test build's real
windows (an invisible Windows desktop, scripts/windows/hidden-desktop.ps1: nothing on
the user's screen).

  1. app menu: "New Tor window" is there and enabled; clicking it starts tor and opens a
     window in its own (Tor) profile
  2. that window's new tab page says "This is a Tor window"
  3. Tor connects; screenshots of the connecting and connected window (avatar "Tor")
  4. the Tor window's app menu (with "New Tor connection for this site"), screenshot

Writes PNGs to logs/tor-shots/ and prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

SHOTS = sumo_cdp.LOGS + "/tor-shots"
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/tor-shots"
HD = sumo_cdp.win_path(sumo_cdp.HERE + "/windows/hidden-desktop.ps1")
MENU_BUTTON = (1168, 62)   # the app menu button in a 1200x800 window
MENU_TOR_ITEM = (124, 122)  # "New Tor window", the 4th item of the app menu
# An official build that is not the installed one (the run copy) has "Relaunch to update Sumo" on top of the menu.
UPDATE_ROW = 48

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


def windows():
    return [line.split("\t") for line in hd("-Action", "list") if "\tChrome_WidgetWin_1\t" in line]


def shot(tag):
    os.makedirs(f"{SHOTS}/{tag}", exist_ok=True)
    for f in os.listdir(f"{SHOTS}/{tag}"):
        os.remove(f"{SHOTS}/{tag}/{f}")
    hd("-Action", "shot", "-OutDir", sumo_cdp.win_path(f"{SHOTS}/{tag}"))


def main():
    sumo_cdp.fresh_profile(PROFILE)
    # --seed-tor-cache DIR: start from a cached relay list (see verify-tor.py).
    if "--seed-tor-cache" not in sys.argv and os.environ.get("SUMO_TOR_SEED_CACHE"):
        sys.argv += ["--seed-tor-cache", os.environ["SUMO_TOR_SEED_CACHE"]]
    if "--seed-tor-cache" in sys.argv:
        import shutil
        shutil.copytree(sys.argv[sys.argv.index("--seed-tor-cache") + 1],
                        PROFILE + "/Sumo Tor/data", ignore=shutil.ignore_patterns("lock"))
    port = sumo_cdp.free_port(9570)
    exe = f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}\\sumo.exe"
    args = (f"--user-data-dir={sumo_cdp.win_path(PROFILE)} --no-first-run --no-default-browser-check "
            f"--mute-audio --remote-debugging-port={port} --remote-allow-origins=* "
            f"--window-size=1200,800 --window-position=0,0 --enable-logging "
            f"--log-file={sumo_cdp.win_path(sumo_cdp.LOGS + '/tor-shots.log')}")
    try:
        sumo_cdp.kill_test_chrome()
        hd("-Action", "launch", "-Exe", exe, "-ArgList", args)
        b = sumo_cdp.browser(port)
        time.sleep(5)
        main_hwnd = windows()[0][0]
        contexts = {t.get("browserContextId") for t in b.call("Target.getTargets")["targetInfos"]
                    if t["type"] == "page"}

        hd("-Action", "click", "-Hwnd", main_hwnd, "-X", str(MENU_BUTTON[0]), "-Y", str(MENU_BUTTON[1]))
        time.sleep(2)
        shot("1-menu")
        menus = [w for w in windows() if w[0] != main_hwnd]
        check("1 app menu opens", bool(menus))
        if not menus:
            return
        official = b"sumo_official_build = true" in open(
            f"{sumo_cdp.LAYOUT['CHROMIUM_SRC']}/out/{sumo_cdp.out_name()}/args.gn", "rb").read()
        hd("-Action", "click", "-Hwnd", menus[0][0], "-X", str(MENU_TOR_ITEM[0]),
           "-Y", str(MENU_TOR_ITEM[1] + (UPDATE_ROW if official else 0)))
        time.sleep(4)
        state = b.call("Tor.getStatus")["status"]
        check("1 New Tor window starts tor", state["state"] != "off", json.dumps(state))
        tor_tabs = [t for t in b.call("Target.getTargets")["targetInfos"]
                    if t["type"] == "page" and t.get("browserContextId") not in contexts]
        check("1 a window opens in its own (Tor) profile", bool(tor_tabs),
              ", ".join(t["url"] for t in tor_tabs))
        shot("2-connecting")
        if tor_tabs:
            t = next(x for x in sumo_cdp.targets(port) if x["id"] == tor_tabs[0]["targetId"])
            pg = sumo_cdp.Cdp(t["webSocketDebuggerUrl"])
            heading = sumo_cdp.evaluate(pg, "document.querySelector('h1') ? "
                                            "document.querySelector('h1').innerText : ''")
            check("2 its new tab page says Tor", heading == "This is a Tor window", heading)
            pg.close()

        start = time.time()
        while state["state"] not in ("ready", "failed") and time.time() - start < 150:
            time.sleep(2)
            state = b.call("Tor.getStatus")["status"]
        check("3 Tor connects", state["state"] == "ready",
              f"{json.dumps(state)} after {time.time() - start:.0f}s")
        time.sleep(2)
        shot("3-connected")
        # 4. The Tor window's own menu ("New Tor connection for this site").
        tor_windows = [w for w in windows() if w[0] != main_hwnd]
        if tor_windows:
            width = int(tor_windows[0][2].split(",")[2])  # the menu button sits 32 px in
            hd("-Action", "click", "-Hwnd", tor_windows[0][0], "-X", str(width - 32),
               "-Y", str(MENU_BUTTON[1]))
            time.sleep(2)
            shot("4-tor-menu")
            check("4 the Tor window's menu opens", len(windows()) > len(tor_windows) + 1)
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
    print(f"\n{'FAIL' if failures else 'PASS'}: Tor window UI ({len(failures)} failure(s)); "
          f"shots in {SHOTS}")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
