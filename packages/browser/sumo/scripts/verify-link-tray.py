#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-link-tray.py — with Sumo Link on, closing Sumo keeps it running in the system tray
(chrome/browser/ui/sumo_link/sumo_link_tray.h), on the test build's real window on a separate invisible
Windows desktop (scripts/windows/hidden-desktop.ps1): nothing appears on the user's screen. Windows are closed
as Alt+F4 or the X closes them (WM_CLOSE); the notice's buttons and checkbox are clicked as Windows routes a
real click.

  1. Link on: closing the last window shows "Sumo keeps running in the tray"; a second close adds nothing;
     Cancel keeps the window and its tabs
  2. OK hides the window: none on screen, Sumo still runs, its tabs are all there
  3. launching Sumo again brings the same window back, with its tabs
  4. "Don't show this again" + OK hides it and turns the notice off; the next close hides at once
  5. Settings > Advanced shows "Keep Sumo running in the tray when closed"; turning it off and on again
     brings the notice back; "Turn this off in Settings" keeps the window and opens the setting ringed
  6. the last window of an Incognito profile closes (its tabs end) and Sumo keeps running; a launch
     opens a new window
  7. the last tab closed: the window closes and Sumo keeps running
  8. a quit (CDP Browser.close) while in the tray ends Sumo: nothing started for the profile still
     runs (no sumo-link, no tor, no agent server), and nothing comes back
  9. the tray switch off: closing ends Sumo
 10. Sumo Link off: closing ends Sumo, no notice
 11. started with no window (the login entry's command): Sumo goes to the tray; a launch opens a window
 12. the same start with Sumo Link off leaves nothing running

The test build has a CDP port, which counts as an automation launch: --sumo-force-link-tray makes the tray
work anyway. Sumo Link's helper runs for the test profile (its login-entry cleanup reads a test key, never
the real one) and is stopped at the end. The tray icon itself is not on this desktop (it has no taskbar): its click and menu
run the same code as the second launch and the quit checked here. Writes PNGs to logs/link-tray-shots/,
prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import importlib.util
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

# The invisible-desktop helpers of the close-question check (windows, clicks, shots).
_spec = importlib.util.spec_from_file_location(
    "verify_close_warning", os.path.join(sumo_cdp.HERE, "verify-close-warning.py"))
cw = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cw)

SHOTS = sumo_cdp.LOGS + "/link-tray-shots"
cw.SHOTS = SHOTS  # the shared helpers write this check's shots into its own folder
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/link-tray"
PROFILE_WIN = None
LOG = sumo_cdp.LOGS + "/link-tray-test.log"
FORCE = "--sumo-force-link-tray"
RUN_KEY = r"Software\SumoLinkTrayTest\Run"
NOTICE = "Sumo keeps running in the tray"
TRAY_PREF = "sumo.link.tray_on_close"
NOTICE_PREF = "sumo.link.tray_notice"
# Never more than 5 tabs open at once; each case closes the tabs it opened.
MAX_TABS = 5

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def ps(command, timeout=60):
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-NonInteractive", "-Command", command],
                       capture_output=True, text=True, timeout=timeout)
    return r.stdout.strip()


def of_this_profile():
    """Every running program started for this test profile (Sumo, its agent server, sumo-link, its tor)."""
    out = ps("Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | "
             "ForEach-Object { \"$($_.Name)`t$($_.CommandLine)\" }")
    return sorted({line.partition("\t")[0] for line in out.splitlines()
                   if PROFILE_WIN and PROFILE_WIN.lower() in line.lower() and "powershell" not in line.lower()})


def stop_link_helpers():
    """Ends this test profile's sumo-link (and so its tor) and removes the test login entry."""
    out = ps("Get-CimInstance Win32_Process -Filter \"Name='sumo-link.exe'\" | "
             "ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }")
    for line in out.splitlines():
        pid, _, cmd = line.partition("\t")
        if PROFILE_WIN and PROFILE_WIN.lower() in cmd.lower() and pid.strip().isdigit():
            ps(f"Stop-Process -Id {int(pid)} -Force -ErrorAction SilentlyContinue")
    ps(f"Remove-Item -Path 'HKCU:\\{RUN_KEY.rsplit(chr(92), 1)[0]}' -Recurse -ErrorAction SilentlyContinue")


def log_text():
    try:
        with open(LOG, encoding="utf-8", errors="replace") as f:
            return f.read()
    except FileNotFoundError:
        return ""


def wait_log(pattern, timeout):
    end = time.time() + timeout
    while time.time() < end:
        if re.search(pattern, log_text()):
            return True
        time.sleep(0.5)
    return False


def local_state_pref(*path, timeout=25, want=None):
    """A Local State value once Sumo has written it (`want`: wait for that value)."""
    end = time.time() + timeout
    value = None
    while time.time() < end:
        try:
            with open(PROFILE + "/Local State") as f:
                value = json.load(f)
            for key in path:
                value = value.get(key, {}) if isinstance(value, dict) else None
            value = None if value == {} else value
        except (FileNotFoundError, json.JSONDecodeError):
            value = None
        if want is None or value == want:
            return value
        time.sleep(1)
    return value


def alive(port):
    """Sumo still runs: its CDP answers."""
    try:
        sumo_cdp.wait_cdp(port, timeout=5)
        return True
    except Exception:
        return False


def wait_dead(port, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        if not alive(port):
            return True
        time.sleep(1)
    return False


def exe():
    return f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}\\sumo.exe"


# What the login entry adds to Sumo's command (sumo_link_manager.cc LoginCommand).
LOGIN_START = "--no-startup-window --sumo-start-in-tray"


def launch(link=True, force=True, extra="", wait=True, cdp=True):
    """cdp=False: no debugging port, as the login entry starts Sumo. (With a port and no window, Chromium keeps
    the browser running for the program that drives it, whatever Sumo decides.)"""
    port = sumo_cdp.free_port(9560)
    debugging = f"--remote-debugging-port={port} --remote-allow-origins=* " if cdp else ""
    args = (f"--user-data-dir={PROFILE_WIN} --no-first-run --no-default-browser-check "
            f"--mute-audio {debugging}"
            f"--window-size=1200,800 --window-position=0,0 --enable-logging "
            f"--log-file={sumo_cdp.win_path(LOG)} --sumo-link-test-run-key={RUN_KEY} "
            f"{FORCE if force else ''} {extra}")
    if os.path.exists(LOG):
        os.remove(LOG)
    cw.hd("-Action", "launch", "-Exe", exe(), "-ArgList", args)
    if not wait:
        return port, None
    b = sumo_cdp.browser(port)
    time.sleep(5)
    return port, b


def launch_again():
    """A second, plain launch (as a shortcut or the taskbar does): it hands over to the running Sumo."""
    cw.hd("-Action", "launch", "-Exe", exe(), "-ArgList", f"--user-data-dir={PROFILE_WIN}")


def fresh(link=True, notice=True):
    state = {"sumo": {"link": {"enabled": link}}}
    if not notice:
        state["sumo"]["link"]["tray_notice"] = False
    sumo_cdp.fresh_profile(PROFILE, local_state=state)


def notices():
    return [w for w in cw.windows() if w[2] == NOTICE]


def wait_notice(timeout):
    end = time.time() + timeout
    while True:
        n = notices()
        if n or time.time() >= end:
            return n[0] if n else None
        time.sleep(0.5)


def wait_main(timeout):
    end = time.time() + timeout
    while time.time() < end:
        m = cw.main_window()
        if m:
            return m
        time.sleep(0.5)
    return None


def notice_parts(path):
    """Where to click in a shot of the notice: {"ok", "cancel", "settings", "checkbox"} -> (x, y), and a note.

    The bottom row of ink holds "Turn this off in Settings" (a text button, far left), then OK (the filled,
    default one; on Windows it comes first) and Cancel; the row above it is the checkbox with its label."""
    a = np.asarray(Image.open(path).convert("RGB")).astype(int)
    colors, counts = np.unique(a.reshape(-1, 3) // 4, axis=0, return_counts=True)
    bg = colors[counts.argmax()] * 4 + 2
    near_bg = np.abs(a - bg).sum(axis=2) < 24
    cols = np.nonzero(near_bg.mean(axis=0) > 0.5)[0]
    rows = np.nonzero(near_bg.mean(axis=1) > 0.5)[0]
    if len(cols) < 100 or len(rows) < 60:
        return None, f"no dialog body found (bg {bg.tolist()})"
    inset = 14
    x0, x1, y0, y1 = cols[0] + inset, cols[-1] - inset, rows[0] + inset, rows[-1] - inset
    body = a[y0:y1, x0:x1]
    ink = np.abs(body - bg).sum(axis=2) > 60
    sat = (body.max(axis=2) - body.min(axis=2)) > 60
    bands = cw.ink_bands(ink)
    if len(bands) < 2:
        return None, f"ink rows {bands}"
    by0, by1 = bands[-1]
    cy = (by0 + by1) // 2 + y0
    ink_cols = np.nonzero(ink[by0:by1 + 1].any(axis=0))[0]
    # A filled button is a run of columns that differ from the dialog's body in most of the row's height:
    # by color (light theme: a blue OK) or by shade (dark theme: a pale grey OK, a dark grey Cancel).
    fill = (np.abs(body - bg).sum(axis=2) > 30) | sat
    dense = np.nonzero(fill[by0:by1 + 1].sum(axis=0) > 0.5 * (by1 - by0 + 1))[0]
    if len(dense) < 10:
        return None, f"no filled button in rows {by0}-{by1}"
    runs, start = [], dense[0]
    for prev, cur in zip(dense, dense[1:]):
        if cur - prev > 3:
            runs.append((start, prev))
            start = cur
    runs.append((start, dense[-1]))
    runs = [r for r in runs if r[1] - r[0] >= 20]
    if not runs:
        return None, f"no button-wide fill in rows {by0}-{by1}"
    if len(runs) >= 2:
        # Both filled (dark theme): OK comes first on Windows, then Cancel.
        (d0, d1), (c0, c1) = runs[-2], runs[-1]
        right = np.arange(c0, c1 + 1)
    else:
        # Only OK filled (light theme): Cancel is the ink to its right.
        d0, d1 = runs[0]
        right = ink_cols[ink_cols > d1 + 2]
    left = ink_cols[ink_cols < d0 - 2]
    if not len(right) or not len(left):
        return None, f"buttons: filled {runs}, right {len(right)} cols, left {len(left)} cols"
    # The text button is the first cluster from the left edge.
    gaps = np.nonzero(np.diff(left) > 20)[0]
    left_end = left[gaps[0]] if len(gaps) else left[-1]
    ok = (int((d0 + d1) // 2 + x0), int(cy))
    cancel = (int((right[0] + right[-1]) // 2 + x0), int(cy))
    settings = (int((left[0] + left_end) // 2 + x0), int(cy))
    cb0, cb1 = bands[-2]
    first = int(np.nonzero(ink[cb0:cb1 + 1].any(axis=0))[0][0])
    checkbox = (int(first + 7 + x0), int((cb0 + cb1) // 2 + y0))
    note = (f"body {x0},{y0}-{x1},{y1}; ink rows {bands}; ok {ok}, cancel {cancel}, settings {settings}, "
            f"checkbox {checkbox}")
    return {"ok": ok, "cancel": cancel, "settings": settings, "checkbox": checkbox}, note


def close_and_find(tag):
    """Closes the last window as the X does; the notice, its shot and where to click, or None."""
    cw.close_window()
    n = wait_notice(10)
    check(f"{tag} closing the last window shows the tray notice", n is not None,
          f"windows {[w[2] for w in cw.windows()]}" if not n else "")
    if not n:
        return None, None, None
    path = cw.shot_of(n[0], tag)
    parts, note = notice_parts(path) if path else (None, "no shot")
    check(f"{tag} the notice's buttons and checkbox are found in its shot", parts is not None, note)
    return n, path, parts


def tab_ids(b):
    return cw.tab_ids(b)


def open_tabs(b, total):
    """The window's tabs made up to `total` (never more than MAX_TABS)."""
    if total > MAX_TABS:
        raise RuntimeError(f"{total} tabs asked, the cap is {MAX_TABS}")
    return cw.open_tabs(b, total)


def open_tab(b, params):
    """One more tab, refused when MAX_TABS are already open."""
    if len(tab_ids(b)) >= MAX_TABS:
        raise RuntimeError(f"{MAX_TABS} tabs already open")
    return b.call("Target.createTarget", params)


def close_case_tabs(b, keep):
    """Closes every tab the case opened beyond `keep`."""
    for t in tab_ids(b):
        if t not in keep:
            b.call("Target.closeTarget", {"targetId": t})
    time.sleep(1)


def settings_page(port, b, ext, highlight=""):
    url = f"chrome-extension://{ext}/app.html#/settings/advanced" + (f"?highlight={highlight}" if highlight else "")
    open_tab(b, {"url": url})
    time.sleep(5)
    _, ws = cw.page_id(port, "settings/advanced")
    return sumo_cdp.Cdp(ws) if ws else None


# The switch inside the tray row (the row carries the highlight id, the switch is its button).
TRAY_SWITCH = "#sumo-link-tray [role=switch]"


def switch_state(pg, selector, timeout=15):
    expr = f"document.querySelector('{selector}')?.getAttribute('aria-checked') ?? 'none'"
    shown = None
    for _ in range(timeout):
        shown = sumo_cdp.evaluate(pg, expr) if pg else None
        if shown in ("true", "false"):
            break
        time.sleep(1)
    return shown


def finish():
    sumo_cdp.kill_test_chrome()
    time.sleep(2)


def main():
    global PROFILE_WIN
    os.makedirs(SHOTS, exist_ok=True)
    os.makedirs(PROFILE, exist_ok=True)
    PROFILE_WIN = sumo_cdp.win_path(PROFILE)
    ext = cw.agent_extension_id()
    try:
        finish()
        stop_link_helpers()

        # 1. The notice; a second close adds nothing; Cancel keeps the window and its tabs.
        fresh()
        port, b = launch()
        tabs = open_tabs(b, 3)
        n, path, parts = close_and_find("1")
        if not parts:
            return
        check("1 the log says the notice was shown", wait_log(r"sumo link tray: notice shown", 5))
        cw.close_window()
        time.sleep(2)
        check("1 closing again while it is up adds nothing", len(notices()) == 1, f"{len(notices())} notices")
        answer = cw.click(n[0], *parts["cancel"])
        time.sleep(2)
        check("1 Cancel closes the notice", notices() == [], f"click: {answer}")
        check("1 the window and its tabs stay", cw.main_window() is not None and tab_ids(b) == tabs,
              f"tabs {len(tab_ids(b))} of {len(tabs)}")

        # 2. OK: the window goes to the tray; Sumo runs on with every tab.
        n, path, parts = close_and_find("2")
        if not parts:
            return
        answer = cw.click(n[0], *parts["ok"])
        time.sleep(3)
        check("2 OK hides the window (none on screen)", cw.main_window() is None and notices() == [],
              f"click: {answer}; windows {[w[2] for w in cw.windows()]}")
        check("2 Sumo still runs", alive(port))
        check("2 its tabs are all there", tab_ids(b) == tabs, f"tabs {len(tab_ids(b))} of {len(tabs)}")
        check("2 the log says it went to the tray", wait_log(r"sumo link tray: window hidden", 5))

        # 3. A second launch brings the same window back.
        launch_again()
        m = wait_main(15)
        check("3 launching Sumo again brings the window back", m is not None,
              f"windows {[w[2] for w in cw.windows()]}")
        check("3 with the same tabs", tab_ids(b) == tabs, f"tabs {len(tab_ids(b))} of {len(tabs)}")
        check("3 the log says it came back", wait_log(r"sumo link tray: Sumo is back from the tray", 5))

        # 4. "Don't show this again" + OK; the next close hides at once.
        n, path, parts = close_and_find("4")
        if not parts:
            return
        answer = cw.click(n[0], *parts["checkbox"])
        time.sleep(1)
        ticked = cw.shot_of(n[0], "4-ticked")
        change = cw.region_change(path, ticked, parts["checkbox"]) if ticked else -1.0
        check("4 the checkbox ticks", change > 8, f"box change {change:.1f}; click: {answer}")
        cw.click(n[0], *parts["ok"])
        time.sleep(3)
        check("4 OK hides the window", cw.main_window() is None and alive(port))
        check("4 the notice is turned off in Local State",
              local_state_pref("sumo", "link", "tray_notice", want=False) is False,
              f"{local_state_pref('sumo', 'link', 'tray_notice', timeout=1)!r}")
        launch_again()
        check("4 back again", wait_main(15) is not None)
        cw.close_window()
        time.sleep(3)
        check("4 the next close hides at once, no notice", notices() == [] and cw.main_window() is None
              and alive(port), f"windows {[w[2] for w in cw.windows()]}")
        launch_again()
        wait_main(15)

        # 5. The switch in Settings; off and on brings the notice back; the notice's Settings button.
        st = settings_page(port, b, ext)
        check("5 Settings shows the tray switch on", switch_state(st, TRAY_SWITCH) == "true",
              f"switch {switch_state(st, TRAY_SWITCH, 1)!r}")
        sumo_cdp.evaluate(st, f"document.querySelector('{TRAY_SWITCH}').click(); true")
        time.sleep(2)
        off = sumo_cdp.evaluate(st, f"new Promise(r => chrome.sumo.getPref('{TRAY_PREF}', p => r(p.value)))")
        sumo_cdp.evaluate(st, f"document.querySelector('{TRAY_SWITCH}').click(); true")
        time.sleep(2)
        on = sumo_cdp.evaluate(st, f"new Promise(r => chrome.sumo.getPref('{TRAY_PREF}', p => r(p.value)))")
        note = sumo_cdp.evaluate(st, f"new Promise(r => chrome.sumo.getPref('{NOTICE_PREF}', p => r(p.value)))")
        check("5 the switch turns the tray off and on again", off is False and on is True, f"{off!r} then {on!r}")
        check("5 turning it on brings the notice back", note is True, f"notice {note!r}")
        st.close()
        close_case_tabs(b, tabs)
        n, path, parts = close_and_find("5")
        if parts:
            answer = cw.click(n[0], *parts["settings"])
            time.sleep(5)
            check("5 'Turn this off in Settings' keeps the window", notices() == [] and cw.main_window() is not None,
                  f"click: {answer}")
            check("5 and opens the setting", wait_log(r"sumo link tray: opened chrome-extension://.*"
                                                      r"highlight=sumo-link-tray", 5))
            _, ws = cw.page_id(port, "highlight=sumo-link-tray")
            ring = None
            if ws:
                pg = sumo_cdp.Cdp(ws)
                for _ in range(15):
                    ring = sumo_cdp.evaluate(pg, "document.getElementById('sumo-link-tray')?.className ?? ''")
                    if ring:
                        break
                    time.sleep(1)
                pg.close()
            check("5 the tray switch is there, ringed", bool(ring) and "ring-2" in ring, f"class {ring!r}")
            close_case_tabs(b, tabs)
        finish()

        # 6. An Incognito profile's last window closes; Sumo keeps running; a launch opens a window.
        port, b = launch()
        ctx = b.call("Target.createBrowserContext")["browserContextId"]
        open_tab(b, {"url": "data:text/html,<title>Private</title>Private",
                     "browserContextId": ctx, "newWindow": True})
        time.sleep(3)
        main = cw.main_window()
        normal = [w for w in cw.windows() if w[1][2] * w[1][3] >= cw.MAIN_MIN_AREA]
        check("6 two windows on screen", len(normal) == 2, f"{len(normal)}")
        # The normal window first (another is on screen: it closes as usual), then the private one.
        regular = [w for w in normal if "Private" not in w[2]]
        if regular:
            cw.hd("-Action", "close", "-Hwnd", str(regular[0][0]))
            time.sleep(4)
        check("6 the normal window closes as usual while another is on screen",
              notices() == [] and len([w for w in cw.windows() if w[1][2] * w[1][3] >= cw.MAIN_MIN_AREA]) == 1)
        cw.close_window()
        time.sleep(5)
        check("6 the private window closes (no notice, nothing on screen)",
              notices() == [] and cw.main_window() is None, f"windows {[w[2] for w in cw.windows()]}")
        check("6 Sumo keeps running", alive(port))
        check("6 the log says Sumo runs in the tray", wait_log(r"sumo link tray: last window closed", 5))
        launch_again()
        check("6 a launch opens a window", wait_main(20) is not None)

        # 7. The last tab closed: the window closes, Sumo keeps running.
        tabs = tab_ids(b)
        for t in tabs[1:]:
            b.call("Target.closeTarget", {"targetId": t})
        time.sleep(2)
        b.call("Target.closeTarget", {"targetId": tabs[0]})
        time.sleep(5)
        check("7 closing the last tab closes the window", cw.main_window() is None,
              f"windows {[w[2] for w in cw.windows()]}")
        check("7 Sumo keeps running", alive(port))

        # 8. A quit while in the tray ends Sumo.
        b.ws.send(json.dumps({"id": 99, "method": "Browser.close"}))
        check("8 a quit (Browser.close) while in the tray ends Sumo", wait_dead(port, 30))
        left = None
        for _ in range(15):
            left = of_this_profile()
            if not left:
                break
            time.sleep(2)
        check("8 nothing of Sumo runs after the quit (no helper, no tor, no agent server)", not left, str(left))
        time.sleep(20)
        check("8 and nothing comes back", not of_this_profile(), str(of_this_profile()))
        finish()

        # 9. The tray switch off: closing ends Sumo.
        sumo_cdp.fresh_profile(PROFILE, local_state={"sumo": {"link": {"enabled": True, "tray_on_close": False}}})
        port, b = launch()
        open_tabs(b, 2)
        cw.close_window()
        time.sleep(3)
        check("9 the tray switch off: no notice and closing ends Sumo",
              notices() == [] and wait_dead(port, 30), f"windows {[w[2] for w in cw.windows()]}")
        finish()

        # 10. Sumo Link off: closing ends Sumo.
        fresh(link=False)
        port, b = launch()
        open_tabs(b, 2)
        cw.close_window()
        time.sleep(3)
        check("10 Sumo Link off: no notice and closing ends Sumo",
              notices() == [] and wait_dead(port, 30), f"windows {[w[2] for w in cw.windows()]}")
        finish()

        # 11. Started with no window (the login entry): Sumo goes to the tray; a launch opens a window.
        fresh(link=True)
        port, b = launch(extra=LOGIN_START)
        check("11 a start with no window: the log says Sumo runs in the tray",
              wait_log(r"sumo link tray: started with no window", 20))
        time.sleep(15)
        check("11 it keeps running with no window", alive(port) and not wait_main(1),
              f"windows {[w[2] for w in cw.windows()]}")
        launch_again()
        check("11 a launch opens a window", bool(wait_main(30)))
        b.ws.send(json.dumps({"id": 99, "method": "Browser.close"}))
        check("11 a quit ends Sumo", wait_dead(port, 30))
        finish()

        # 12. The same start with Sumo Link off: there is no tray to go to, so Sumo ends by itself.
        fresh(link=False)
        launch(extra=LOGIN_START, wait=False, cdp=False)
        check("12 Sumo Link off: the log says Sumo ends",
              wait_log(r"sumo link tray: started with no window and no tray to go to", 30))
        gone = None
        for _ in range(45):
            time.sleep(2)
            gone = not of_this_profile()
            if gone:
                break
        check("12 Sumo Link off: a start with no window leaves nothing running", gone, str(of_this_profile()))
    except Exception as e:
        check("run", False, repr(e))
    finally:
        finish()
        stop_link_helpers()
    print(f"\n{'FAIL' if failures else 'PASS'}: Sumo Link tray ({len(failures)} failure(s)); shots in {SHOTS}")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
