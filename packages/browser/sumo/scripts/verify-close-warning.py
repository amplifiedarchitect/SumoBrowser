#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-close-warning.py — the question before closing a window with several tabs, on the test
build's real window, on a separate invisible Windows desktop (scripts/windows/hidden-desktop.ps1):
nothing appears on the user's screen. Windows are closed as Alt+F4 or the X closes them (WM_CLOSE);
the dialog's buttons and checkbox are clicked as Windows routes a real click.

  1. closing a window with 3 tabs asks "Close all 3 tabs?"; closing again while it is up asks nothing more
  2. "Cancel" keeps the window and its tabs
  3. "Don't ask me again" + "Close all" closes the window and turns the question off (the profile pref)
  4. after that, closing never asks
  5. the switch in Settings > Advanced turns it back on; the agents' close (CDP Browser.closeWindow)
     never asks
  6. a window with 1 tab never asks
  7. the assistant's close (chrome.windows.remove from the agent extension) never asks
  8. a launch made for automation (a CDP port, no test switch) never asks

The test build has a CDP port, which counts as an automation launch: --sumo-force-close-warning makes it
ask anyway (except in 8). Writes PNGs to logs/close-warning-shots/, prints PASS/FAIL lines; exits 1 on any
FAIL.
"""
import json
import os
import re
import subprocess
import sys
import time

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

SHOTS = sumo_cdp.LOGS + "/close-warning-shots"
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/close-warning"
LOG = sumo_cdp.LOGS + "/close-warning-test.log"
HD = sumo_cdp.win_path(sumo_cdp.HERE + "/windows/hidden-desktop.ps1")
FORCE = "--sumo-force-close-warning"
PREF = "sumo.close_warning.enabled"
QUESTION = re.compile(r"^Close all (\d+) tabs\?$")
MAIN_MIN_AREA = 600 * 400

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def agent_extension_id():
    return sumo_cdp.agent_extension_id()  # the ID the build used (gn sumo_agent_extension_id)


def hd(*args, timeout=60):
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", HD,
                        *args], capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip()[:400])
    return [line for line in r.stdout.splitlines() if line.strip()]


def windows():
    """Visible test-build windows: [(hwnd, (x, y, w, h), title)]. The invisible desktop lives while the browser
    runs: once its last window has closed and it has exited, the desktop is gone too, and so are its windows."""
    out = []
    try:
        lines = hd("-Action", "list")
    except RuntimeError as e:
        if "OpenDesktop failed: 2" in str(e):
            return []
        raise
    for line in lines:
        parts = line.split("\t")
        if len(parts) >= 3 and parts[1] == "Chrome_WidgetWin_1":
            x, y, w, h = (int(v) for v in parts[2].split(","))
            out.append((int(parts[0]), (x, y, w, h), parts[3] if len(parts) > 3 else ""))
    return out


def main_window():
    big = [w for w in windows() if w[1][2] * w[1][3] >= MAIN_MIN_AREA]
    return max(big, key=lambda w: w[1][2] * w[1][3]) if big else None


def questions():
    return [w for w in windows() if QUESTION.match(w[2])]


def wait_question(timeout):
    end = time.time() + timeout
    while True:
        q = questions()
        if q or time.time() >= end:
            return q[0] if q else None
        time.sleep(0.5)


def wait_gone(timeout):
    """True once the main window has closed."""
    end = time.time() + timeout
    while time.time() < end:
        if main_window() is None:
            return True
        time.sleep(0.5)
    return False


def close_window():
    """Alt+F4 / the X: WM_CLOSE to the main window."""
    m = main_window()
    if not m:
        raise RuntimeError("no main window to close")
    hd("-Action", "close", "-Hwnd", str(m[0]))


def click(hwnd, x, y):
    """A click as Windows routes a real one (hidden-desktop.ps1: hit test, WM_MOUSEACTIVATE, then the button
    messages); the answer says when a real click would be thrown away."""
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", HD, "-Action", "click",
                        "-Hwnd", str(hwnd), "-X", str(x), "-Y", str(y)], capture_output=True, text=True, timeout=60)
    return " ".join((r.stdout + " " + r.stderr).split())[:200]


def shot_of(hwnd, tag):
    d = f"{SHOTS}/{tag}"
    os.makedirs(d, exist_ok=True)
    for f in os.listdir(d):
        os.remove(f"{d}/{f}")
    for line in hd("-Action", "shot", "-OutDir", sumo_cdp.win_path(d)):
        path, h = line.split("\t")
        if int(h) == hwnd:
            return f"{d}/" + path.split("\\")[-1]
    return None


def ink_bands(mask, gap=2):
    """Runs of rows that hold any ink: [(first, last)], runs closer than `gap` rows merged."""
    rows = np.nonzero(mask.any(axis=1))[0]
    bands = []
    for r in rows:
        if bands and r - bands[-1][1] <= gap + 1:
            bands[-1][1] = r
        else:
            bands.append([r, r])
    return [(int(b0), int(b1)) for b0, b1 in bands]


def dialog_parts(path):
    """Where to click in a shot of the question: {"close_all", "cancel", "checkbox"} -> (x, y), and a note.

    The body is the shot's most common colour (any shadow round it is not); the bottom row of ink is the two
    buttons ("Close all" is the coloured, default one; on Windows it comes first), the row above it is the
    checkbox with its label."""
    a = np.asarray(Image.open(path).convert("RGB")).astype(int)
    colors, counts = np.unique(a.reshape(-1, 3) // 4, axis=0, return_counts=True)
    bg = colors[counts.argmax()] * 4 + 2
    near_bg = np.abs(a - bg).sum(axis=2) < 24
    cols = np.nonzero(near_bg.mean(axis=0) > 0.5)[0]
    rows = np.nonzero(near_bg.mean(axis=1) > 0.5)[0]
    if len(cols) < 100 or len(rows) < 60:
        return None, f"no dialog body found (bg {bg.tolist()})"
    inset = 14  # past the rounded corners
    x0, x1, y0, y1 = cols[0] + inset, cols[-1] - inset, rows[0] + inset, rows[-1] - inset
    body = a[y0:y1, x0:x1]
    ink = np.abs(body - bg).sum(axis=2) > 60
    sat = (body.max(axis=2) - body.min(axis=2)) > 60
    bands = ink_bands(ink)
    if len(bands) < 2:
        return None, f"ink rows {bands}"
    by0, by1 = bands[-1]
    cy = (by0 + by1) // 2 + y0
    ink_cols = np.nonzero(ink[by0:by1 + 1].any(axis=0))[0]
    # The default button is filled with the accent colour: its columns are mostly coloured (the other
    # button's text may be coloured too, but thinly).
    dense = np.nonzero(sat[by0:by1 + 1].sum(axis=0) > 0.5 * (by1 - by0 + 1))[0]
    if len(dense) >= 10:
        d0, d1 = int(dense[0]), int(dense[-1])
    else:  # no coloured button: split the row at its widest gap; on Windows the default button comes first
        k = int(np.argmax(np.diff(ink_cols))) if len(ink_cols) > 1 else 0
        d0, d1 = int(ink_cols[0]), int(ink_cols[k])
    other = ink_cols[ink_cols > d1 + 2]
    if not len(other):
        other = ink_cols[ink_cols < d0 - 2]
    if not len(other):
        return None, f"one button in rows {by0}-{by1} (columns {d0}-{d1})"
    close_all = (int((d0 + d1) // 2 + x0), int(cy))
    cancel = (int((other[0] + other[-1]) // 2 + x0), int(cy))
    cb0, cb1 = bands[-2]
    left = int(np.nonzero(ink[cb0:cb1 + 1].any(axis=0))[0][0])
    checkbox = (int(left + 7 + x0), int((cb0 + cb1) // 2 + y0))
    note = (f"body {x0},{y0}-{x1},{y1}; ink rows {bands}; default button columns {d0}-{d1}; "
            f"close all {close_all}, cancel {cancel}, checkbox {checkbox}")
    return {"close_all": close_all, "cancel": cancel, "checkbox": checkbox}, note


def region_change(path_a, path_b, center, r=12):
    a = np.asarray(Image.open(path_a).convert("RGB")).astype(int)
    b = np.asarray(Image.open(path_b).convert("RGB")).astype(int)
    x, y = center
    if a.shape != b.shape:
        return -1.0
    return float(np.abs(a[y - r:y + r, x - r:x + r] - b[y - r:y + r, x - r:x + r]).mean())


def log_text():
    try:
        with open(LOG, encoding="utf-8", errors="replace") as f:
            return f.read()
    except FileNotFoundError:
        return ""


def wait_log(pattern, timeout):
    end = time.time() + timeout
    while time.time() < end:
        m = re.search(pattern, log_text())
        if m:
            return m
        time.sleep(0.5)
    return None


def saved_pref(timeout=25):
    """The pref in the profile's Preferences file, once Sumo has written it (None while unset)."""
    end = time.time() + timeout
    value = None
    while time.time() < end:
        try:
            with open(PROFILE + "/Default/Preferences") as f:
                value = json.load(f).get("sumo", {}).get("close_warning", {}).get("enabled")
        except (FileNotFoundError, json.JSONDecodeError):
            value = None
        if value is False:
            return value
        time.sleep(1)
    return value


def tab_ids(b):
    """The tabs in the window's tab strip (CDP "tab" targets; extension pages without a tab are not one)."""
    infos = b.call("Target.getTargets", {"filter": [{"type": "tab"}]}).get("targetInfos", [])
    return sorted(t["targetId"] for t in infos if t.get("type") == "tab")


def page_id(port, url_part):
    for t in sumo_cdp.targets(port):
        if t.get("type") == "page" and url_part in t.get("url", ""):
            return t["id"], t["webSocketDebuggerUrl"]
    return None, None


def launch(force=True):
    port = sumo_cdp.free_port(9560)
    exe = f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}\\sumo.exe"
    args = (f"--user-data-dir={sumo_cdp.win_path(PROFILE)} --no-first-run --no-default-browser-check "
            f"--mute-audio --remote-debugging-port={port} --remote-allow-origins=* "
            f"--window-size=1200,800 --window-position=0,0 --enable-logging "
            f"--log-file={sumo_cdp.win_path(LOG)} {FORCE if force else ''}")
    if os.path.exists(LOG):
        os.remove(LOG)
    hd("-Action", "launch", "-Exe", exe, "-ArgList", args)
    b = sumo_cdp.browser(port)
    time.sleep(5)
    return port, b


def open_tabs(b, total):
    """Opens tabs until the window has `total`; returns their ids."""
    have = tab_ids(b)
    if not have:
        raise RuntimeError("CDP lists no tab targets (Target.getTargets filter type tab)")
    for i in range(len(have), total):
        b.call("Target.createTarget", {"url": f"data:text/html,<title>Tab {i + 1}</title>Tab {i + 1}"})
    time.sleep(2)
    return tab_ids(b)


def finish():
    """Ends the run's browser and its invisible desktop."""
    sumo_cdp.kill_test_chrome()
    time.sleep(2)


def ask_and_find(tag, expected_tabs):
    """Closes the window as the X does; the question, its shot and where to click, or None."""
    close_window()
    q = wait_question(10)
    check(f"{tag} closing a window with {expected_tabs} tabs asks", q is not None and
          QUESTION.match(q[2]).group(1) == str(expected_tabs),
          f"question {q[2]!r}" if q else f"no question; windows {[w[2] for w in windows()]}")
    if not q:
        return None, None, None
    path = shot_of(q[0], tag)
    parts, note = dialog_parts(path) if path else (None, "no shot")
    check(f"{tag} the question's buttons and checkbox are found in its shot", parts is not None, note)
    return q, path, parts


def main():
    os.makedirs(SHOTS, exist_ok=True)
    ext = agent_extension_id()
    try:
        finish()
        # 1-3. Asks; a second close adds nothing; Cancel keeps; "Don't ask me again" + "Close all".
        sumo_cdp.fresh_profile(PROFILE)
        port, b = launch()
        tabs = open_tabs(b, 3)
        q, path, parts = ask_and_find("1", len(tabs))
        if not parts:
            return
        check("1 the log says it asked", wait_log(rf"sumo close warning: asking before closing {len(tabs)} tabs", 5)
              is not None)
        close_window()
        time.sleep(2)
        check("1 closing again while it is up asks nothing more", len(questions()) == 1,
              f"{len(questions())} questions up")
        answer = click(q[0], *parts["cancel"])
        time.sleep(2)
        check("2 Cancel closes the question", questions() == [], f"click: {answer}")
        check("2 the window and its tabs stay", main_window() is not None and tab_ids(b) == tabs,
              f"tabs {len(tab_ids(b))} of {len(tabs)}")
        check("2 the log says kept open", wait_log(r"sumo close warning: kept open", 5) is not None)

        q, path, parts = ask_and_find("3", len(tabs))
        if not parts:
            return
        answer = click(q[0], *parts["checkbox"])
        time.sleep(1)
        ticked = shot_of(q[0], "3-ticked")
        change = region_change(path, ticked, parts["checkbox"]) if ticked else -1.0
        check("3 the checkbox ticks", change > 8, f"box change {change:.1f}; click: {answer}")
        answer = click(q[0], *parts["close_all"])
        check("3 Close all closes the window", wait_gone(10), f"click: {answer}")
        check("3 the log says close all (don't ask again)",
              wait_log(r"sumo close warning: close all \(don't ask again\)", 5) is not None)
        check("3 the question is turned off in the profile", saved_pref() is False, f"pref {saved_pref(1)!r}")
        finish()

        # 4. Off: closing never asks.
        port, b = launch()
        tabs = open_tabs(b, 3)
        close_window()
        time.sleep(5)
        check("4 turned off, closing 3 tabs never asks", questions() == [] and wait_gone(10),
              f"windows {[w[2] for w in windows()]}")
        check("4 the log has no question", "asking before closing" not in log_text())
        finish()

        # 5. Settings > Advanced turns it back on; then the agents' close never asks.
        port, b = launch()
        b.call("Target.createTarget", {"url": f"chrome-extension://{ext}/app.html#/settings/advanced"})
        time.sleep(5)
        st_id, st_ws = page_id(port, "settings/advanced")
        st = sumo_cdp.Cdp(st_ws) if st_ws else None
        state = "document.getElementById('close-warning-enabled')?.getAttribute('aria-checked') ?? 'none'"
        shown = None
        for _ in range(15):
            shown = sumo_cdp.evaluate(st, state) if st else None
            if shown in ("true", "false"):
                break
            time.sleep(1)
        check("5 Settings shows the switch off", shown == "false", f"switch {shown!r}")
        sumo_cdp.evaluate(st, "document.getElementById('close-warning-enabled').click(); true")
        time.sleep(1)
        pref = sumo_cdp.evaluate(st, f"new Promise(r => chrome.sumo.getPref('{PREF}', p => r(p.value)))")
        check("5 the switch turns it back on", pref is True, f"pref {pref!r}")
        tabs = tab_ids(b)
        q, path, parts = ask_and_find("5", len(tabs))
        if parts:
            click(q[0], *parts["cancel"])
            time.sleep(2)
        check("5 kept open", main_window() is not None and questions() == [])
        win = b.call("Browser.getWindowForTarget", {"targetId": st_id})["windowId"]
        b.call("Browser.closeWindow", {"windowId": win})
        time.sleep(3)
        check("5 the agents' close (Browser.closeWindow) never asks", questions() == [] and wait_gone(10),
              f"windows {[w[2] for w in windows()]}")
        finish()

        # 6. One tab: never asks.
        sumo_cdp.fresh_profile(PROFILE)
        port, b = launch()
        tabs = tab_ids(b)
        close_window()
        time.sleep(4)
        check("6 a window with 1 tab never asks", len(tabs) == 1 and questions() == [] and wait_gone(10),
              f"{len(tabs)} tabs; windows {[w[2] for w in windows()]}")
        finish()

        # 7. The assistant's close: chrome.windows.remove from the agent extension.
        sumo_cdp.fresh_profile(PROFILE)
        port, b = launch()
        open_tabs(b, 2)
        b.call("Target.createTarget", {"url": f"chrome-extension://{ext}/app.html"})
        time.sleep(4)
        _, app_ws = page_id(port, f"chrome-extension://{ext}/app.html")
        if app_ws:
            ap = sumo_cdp.Cdp(app_ws)
            ap.ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {
                "expression": "chrome.windows.getCurrent().then(w => chrome.windows.remove(w.id))"}}))
            time.sleep(4)
        check("7 the assistant's close (chrome.windows.remove) never asks",
              bool(app_ws) and questions() == [] and wait_gone(10),
              f"app page {bool(app_ws)}; windows {[w[2] for w in windows()]}")
        finish()

        # 8. A launch made for automation (no test switch): never asks.
        sumo_cdp.fresh_profile(PROFILE)
        port, b = launch(force=False)
        open_tabs(b, 3)
        close_window()
        time.sleep(4)
        check("8 an automation launch never asks", questions() == [] and wait_gone(10),
              f"windows {[w[2] for w in windows()]}")
    except Exception as e:
        check("run", False, repr(e))
    finally:
        finish()
    print(f"\n{'FAIL' if failures else 'PASS'}: close warning ({len(failures)} failure(s)); shots in {SHOTS}")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
