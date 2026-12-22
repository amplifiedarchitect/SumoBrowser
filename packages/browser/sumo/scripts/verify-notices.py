#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-notices.py — Sumo notifications (the bottom-right popup) on the test build's real
window, on a separate invisible Windows desktop (scripts/windows/hidden-desktop.ps1): nothing
appears on the user's screen. The build reads a test feed (--sumo-notices-url) served here.

  1. a pushed notice shows within seconds as its own small window at the bottom right of the
     work area, with its title, text and 50x50 thumbnail; the page being typed in keeps the focus
  2. a click on the notice opens its link in a new tab; it never shows again
  3. "Turn off these notifications" opens Settings > Advanced at the Sumo notifications card
  4. nothing shows while the window is full screen; it shows once full screen ends; going full
     screen while it is open closes it
  5. left alone it leaves on its own (20 s)
  6. Settings: switching off asks first; "Keep on" keeps them on, "Turn off" turns them
     off; while off nothing shows
  7. an Incognito-only browser never shows one

Writes PNGs to logs/notices-shots/ and prints PASS/FAIL lines; exits 1 on any FAIL. Not
checked here: the sound (Windows plays the user's "Notification" sound; the log says when).
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

SHOTS = sumo_cdp.LOGS + "/notices-shots"
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/notices"
LOG = sumo_cdp.LOGS + "/notices-test.log"
HD = sumo_cdp.win_path(sumo_cdp.HERE + "/windows/hidden-desktop.ps1")
AUDIO = sumo_cdp.win_path(sumo_cdp.HERE + "/windows/audio-sessions.ps1")
# The sound watch covers the first notice only: pushed 2 s in, shown within the test feed's 5 s fetch + 2 s tick.
SOUND_WATCH_S = 20
PAGE = """<!doctype html><title>Notices test</title>
<h1 style="font-family:sans-serif">Typing here</h1><input id="q" style="font-size:20px">"""
LANDING = "<!doctype html><title>Notice landing</title><h1>Landed</h1>"
# A 120x80 picture (cut to a 50x50 thumbnail): a blue field with a white bar.
THUMB_COLOR = (46, 109, 223)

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
    """Visible test-build windows: [(hwnd, (x, y, w, h), title)]."""
    out = []
    for line in hd("-Action", "list"):
        parts = line.split("\t")
        if len(parts) >= 3 and parts[1] == "Chrome_WidgetWin_1":
            x, y, w, h = (int(v) for v in parts[2].split(","))
            out.append((int(parts[0]), (x, y, w, h), parts[3] if len(parts) > 3 else ""))
    return out


def popup(title, timeout=0):
    """The popup window whose title is `title`, waiting up to `timeout` s."""
    end = time.time() + timeout
    while True:
        found = [w for w in windows() if w[2] == title]
        if found or time.time() >= end:
            return found[0] if found else None
        time.sleep(1)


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
        time.sleep(1)
    return None


def click(hwnd, x, y):
    """A click as Windows routes a real one (hidden-desktop.ps1: hit test, WM_MOUSEACTIVATE, then the button
    messages); the answer says when a real click would be thrown away."""
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", HD, "-Action", "click",
                        "-Hwnd", str(hwnd), "-X", str(x), "-Y", str(y)], capture_output=True, text=True, timeout=60)
    return " ".join((r.stdout + " " + r.stderr).split())[:200]


def start_sound_watch(seconds):
    """Listens on the default playback device for sound from the test build's own processes (audio-sessions.ps1)."""
    return subprocess.Popen([sumo_cdp.PS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", AUDIO,
                             "-Seconds", str(seconds), "-PathPrefix", sumo_cdp.RUN_DIR_WIN + "\\"],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def sound_bursts(watch, seconds):
    out = watch.communicate(timeout=seconds + 60)[0]
    m = re.search(r"BURSTS (\d+)", out)
    return (int(m.group(1)) if m else -1), " ".join(out.split())[:200]


def close_button_center(path):
    """The X at the popup's top right: the centre of its light pixels in that corner."""
    im = np.asarray(Image.open(path).convert("L")).astype(int)
    h, w = im.shape
    y0, y1, x0, x1 = 8, min(70, h), max(0, w - 70), w - 8
    ys, xs = np.nonzero(im[y0:y1, x0:x1] > 170)
    if len(xs) < 8:
        return None
    return int(xs.mean()) + x0, int(ys.mean()) + y0


def last_wait_reason():
    reasons = re.findall(r"sumo notices: waiting: (.*)", log_text())
    return reasons[-1] if reasons else "none logged"


class Feed:
    """The test feed: catalog.json and a landing page in a served folder."""

    def __init__(self):
        self.dir = tempfile.mkdtemp(prefix="sumo-notices-")
        self.notices = []
        with open(f"{self.dir}/index.html", "w") as f:
            f.write(PAGE)
        with open(f"{self.dir}/landing.html", "w") as f:
            f.write(LANDING)
        self.write()
        self.srv, self.port = sumo_cdp.serve(self.dir)

    def url(self, name):
        return f"http://127.0.0.1:{self.port}/{name}"

    def write(self):
        tmp = f"{self.dir}/catalog.tmp"
        with open(tmp, "w") as f:
            json.dump({"notices": self.notices}, f)
        os.replace(tmp, f"{self.dir}/catalog.json")

    def push(self, nid, title, text, image=None):
        n = {"id": nid, "kind": "news", "title": title, "text": text,
             "link": self.url("landing.html") + "?" + nid}
        if image:
            n["image"] = image
        self.notices.append(n)
        self.write()


def thumbnail_data_url():
    import base64
    import io
    img = Image.new("RGB", (120, 80), THUMB_COLOR)
    img.paste((255, 255, 255), (0, 35, 120, 45))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def blue_text_center(path, top_fraction):
    """Centre of the link-blue pixels in the lower part of a popup shot (the footnote link)."""
    a = np.asarray(Image.open(path).convert("RGB")).astype(int)
    h = a.shape[0]
    part = a[int(h * top_fraction):]
    r, g, b = part[..., 0], part[..., 1], part[..., 2]
    blue = (b > 150) & (b - r > 60) & (b - g > 20)
    ys, xs = np.nonzero(blue)
    if len(xs) < 15:
        return None
    return int(xs.mean()), int(ys.mean()) + int(h * top_fraction)


def has_thumbnail(path):
    """The thumbnail's blue square on the left of the popup's body."""
    a = np.asarray(Image.open(path).convert("RGB")).astype(int)
    left = a[:, : a.shape[1] // 3]
    near = np.all(np.abs(left - np.array(THUMB_COLOR)) < 30, axis=2)
    return int(near.sum())


def launch(feed, extra=""):
    port = sumo_cdp.free_port(9520)
    exe = f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}\\sumo.exe"
    args = (f"--user-data-dir={sumo_cdp.win_path(PROFILE)} --no-first-run --no-default-browser-check "
            f"--mute-audio --remote-debugging-port={port} --remote-allow-origins=* "
            f"--window-size=1200,800 --window-position=0,0 --enable-logging "
            f"--log-file={sumo_cdp.win_path(LOG)} "
            f"--sumo-notices-url={feed.url('catalog.json')} {extra} {feed.url('index.html')}")
    if os.path.exists(LOG):
        os.remove(LOG)
    hd("-Action", "launch", "-Exe", exe, "-ArgList", args)
    b = sumo_cdp.browser(port)
    time.sleep(6)
    return port, b


def close(port):
    try:
        bb = sumo_cdp.browser(port)
        bb.ws.send(json.dumps({"id": 1, "method": "Browser.close"}))
        bb.close()
    except Exception:
        pass
    time.sleep(4)
    sumo_cdp.kill_test_chrome()


def page_tab(port, url_part):
    for t in sumo_cdp.targets(port):
        if t.get("type") == "page" and url_part in t.get("url", ""):
            return t
    return None


def set_window_state(b, target_id, state):
    win = b.call("Browser.getWindowForTarget", {"targetId": target_id})["windowId"]
    b.call("Browser.setWindowBounds", {"windowId": win, "bounds": {"windowState": state}})


def main():
    os.makedirs(SHOTS, exist_ok=True)
    feed = Feed()
    ext = agent_extension_id()
    sumo_cdp.fresh_profile(PROFILE)
    port = None
    try:
        sumo_cdp.kill_test_chrome()
        port, b = launch(feed)
        check("0 the service reads the test feed",
              wait_log(r"sumo notices: on, catalog .*\(test feed\)", 20) is not None)
        tab = page_tab(port, "index.html")
        pg = sumo_cdp.Cdp(tab["webSocketDebuggerUrl"])
        b.call("Target.activateTarget", {"targetId": tab["id"]})
        # On the invisible desktop the tab made from the command line stays blank (its navigation never starts),
        # so the page is loaded over CDP, as the other smoke checks do.
        sumo_cdp.navigate(pg, feed.url("index.html"), settle=3)
        ready = sumo_cdp.evaluate(pg, "document.getElementById('q').focus(); "
                                      "document.getElementById('q').value = 'abc'; "
                                      "document.activeElement.id")
        check("1 the page to type in is loaded and focused", ready == "q", f"got {ready!r}")
        # The invisible desktop never gives a window the system focus, so document.hasFocus() can read false
        # there before anything shows: the check is that the popup changes nothing about it.
        focus_expr = ("JSON.stringify([document.hasFocus(), "
                      "document.activeElement && document.activeElement.id])")
        before = sumo_cdp.evaluate(pg, focus_expr)

        # 1. Shows, bottom right, thumbnail, focus kept, one sound heard on the playback device.
        watch = start_sound_watch(SOUND_WATCH_S)
        time.sleep(2)
        feed.push("t-1", "Sumo test notice", "A short line of text for the test.",
                  thumbnail_data_url())
        p = popup("Sumo test notice", timeout=25)
        check("1 the pushed notice shows as its own window", p is not None,
              "" if p else f"last wait reason: {last_wait_reason()}")
        if not p:
            return
        m = re.search(r"popup shown at (-?\d+),(-?\d+) (\d+)x(\d+) in work area "
                      r"(-?\d+),(-?\d+) (\d+)x(\d+)", log_text())
        if m:
            x, y, w, h, wx, wy, ww, wh = (int(v) for v in m.groups())
            right_gap, bottom_gap = (wx + ww) - (x + w), (wy + wh) - (y + h)
            check("1 at the bottom right of the work area",
                  0 <= right_gap <= 40 and 0 <= bottom_gap <= 40 and w <= 420,
                  f"popup {x},{y} {w}x{h}; work area {wx},{wy} {ww}x{wh}")
        else:
            check("1 at the bottom right of the work area", False, "no position in the log")
        path = shot_of(p[0], "1-shown")
        if path:
            Image.open(path).save(f"{SHOTS}/1-popup.png")
        n = has_thumbnail(path) if path else 0
        check("1 the 50x50 thumbnail is drawn", n > 1500, f"{n} px of its blue")
        after = sumo_cdp.evaluate(pg, focus_expr)
        pg.call("Input.insertText", {"text": "x"})
        typed = sumo_cdp.evaluate(pg, "document.getElementById('q').value")
        check("1 the page being typed in keeps the focus",
              before == after and json.loads(after or "[]")[1:] == ["q"] and typed == "abcx",
              f"before {before}, after {after}, typed {typed!r}")

        # 2. Click the notice: its link opens; never shown again. Right away, while it shows (20 s).
        answer = click(p[0], p[1][2] // 3, int(p[1][3] * 0.45))
        time.sleep(4)
        # 1 (sound): the watch ends before the next notice can make a sound of its own.
        bursts, heard = sound_bursts(watch, SOUND_WATCH_S)
        # Played once into Windows' System Sounds is the check; whether that channel is muted in the volume mixer
        # is the user's own setting (never a failure), so it is only reported in the detail.
        check("1 the Windows notification sound plays once",
              bursts == 1 and log_text().count("sumo notices: sound played") == 1,
              f"{heard}; log: {[l[-80:] for l in log_text().splitlines() if 'sound' in l][:3]}")
        landed = page_tab(port, "landing.html?t-1")
        check("2 a click opens the notice's link in a new tab", landed is not None,
              f"click: {answer}; log: {'clicked' if 't-1 clicked' in log_text() else 'no click logged'}")
        check("2 the popup is gone after the click", popup("Sumo test notice") is None)

        # 3. The turn-off link opens the setting.
        feed.push("t-2", "Second test notice", "Its link is the way to turn them off.")
        p = popup("Second test notice", timeout=20)
        check("3 the next notice shows", p is not None)
        if p:
            path = shot_of(p[0], "3-shown")
            at = blue_text_center(path, 0.6) if path else None
            check("3 the turn-off link is drawn", at is not None)
            if at:
                answer = click(p[0], at[0], at[1])
                time.sleep(4)
                setting = page_tab(port, "highlight=sumo-notifications")
                check("3 the link opens Settings > Advanced at the card", setting is not None,
                      setting["url"] if setting else f"no settings tab; click: {answer}")

        # 4. Never over full screen.
        b.call("Target.activateTarget", {"targetId": tab["id"]})
        time.sleep(1)
        set_window_state(b, tab["id"], "fullscreen")
        time.sleep(2)
        feed.push("t-3", "Full screen test", "Must wait until full screen ends.")
        time.sleep(15)
        check("4 nothing shows while the window is full screen",
              popup("Full screen test") is None and "waiting: full screen: a Sumo window" in log_text(),
              f"last wait reason: {last_wait_reason()}")
        set_window_state(b, tab["id"], "normal")
        p = popup("Full screen test", timeout=20)
        check("4 it shows once full screen ends", p is not None)
        if p:
            set_window_state(b, tab["id"], "fullscreen")
            time.sleep(3)
            check("4 going full screen closes it",
                  popup("Full screen test") is None and "t-3 hidden" in log_text())
            set_window_state(b, tab["id"], "normal")
            time.sleep(2)

        # 5. Left alone, it leaves on its own.
        feed.push("t-4", "Timeout test", "Leaves after 20 seconds.")
        p = popup("Timeout test", timeout=20)
        if p:
            time.sleep(24)
        check("5 left alone it leaves on its own",
              p is not None and popup("Timeout test") is None and "t-4 timed out" in log_text())

        # 5b. The X closes it.
        feed.push("t-5", "Close button test", "The X closes this one.")
        p = popup("Close button test", timeout=20)
        check("5b the next notice shows", p is not None)
        if p:
            path = shot_of(p[0], "5b-shown")
            at = close_button_center(path) if path else None
            check("5b the X is drawn", at is not None)
            if at:
                answer = click(p[0], at[0], at[1])
                time.sleep(3)
                check("5b the X closes it", popup("Close button test") is None and "t-5 dismissed" in log_text(),
                      f"click at {at}: {answer}")

        # 2 (again). Shown notices never return.
        time.sleep(8)
        again = [w for w in windows() if w[2] in ("Sumo test notice", "Second test notice",
                                                  "Full screen test", "Timeout test", "Close button test")]
        check("2 a shown notice never shows again", not again, str(again))

        # 6. Settings: off asks first; keep / turn off; off = nothing shows.
        settings_url = (f"chrome-extension://{ext}/app.html#/settings/advanced"
                        "?highlight=sumo-notifications")
        b.call("Target.createTarget", {"url": settings_url})
        time.sleep(5)
        st = sumo_cdp.Cdp(page_tab(port, "highlight=sumo-notifications")["webSocketDebuggerUrl"])
        pref = ("new Promise(r => chrome.sumo.getPref('sumo.notices.enabled', p => r(p.value)))")
        click_switch = "document.getElementById('sumo-notices-enabled').click(); true"
        click_button = ("(t => {{ const b = [...document.querySelectorAll('button')]"
                        ".find(x => x.textContent.trim() === t); b && b.click(); return !!b; }})({!r})")
        dialog = "document.body.innerText.includes('Turn off Sumo notifications?')"
        check("6 the card is there", sumo_cdp.evaluate(st, "!!document.getElementById('sumo-notifications')"))
        sumo_cdp.evaluate(st, click_switch)
        time.sleep(1)
        check("6 switching off asks first", sumo_cdp.evaluate(st, dialog) is True)
        check("6 the question offers a tip",
              sumo_cdp.evaluate(st, "!!document.querySelector('a[href*=\"/sumo/donate\"]')") is True)
        sumo_cdp.evaluate(st, click_button.format("Keep on"))
        time.sleep(1)
        check("6 'Keep on' keeps them on", sumo_cdp.evaluate(st, pref) is True)
        sumo_cdp.evaluate(st, click_switch)
        time.sleep(1)
        sumo_cdp.evaluate(st, click_button.format("Turn off"))
        time.sleep(1)
        check("6 'Turn off' turns them off", sumo_cdp.evaluate(st, pref) is False)
        b.call("Target.activateTarget", {"targetId": tab["id"]})
        feed.push("t-5", "Off test", "Must not show while they are off.")
        time.sleep(12)
        check("6 while off nothing shows", popup("Off test") is None)
        sumo_cdp.evaluate(st, click_switch)
        time.sleep(1)
        check("6 switching on needs no question", sumo_cdp.evaluate(st, pref) is True)
        close(port)
        port = None

        # 7. Incognito only: never.
        sumo_cdp.fresh_profile(PROFILE)
        port, b = launch(feed, "--incognito")
        feed.push("t-6", "Incognito test", "Must never show in Incognito.")
        time.sleep(15)
        check("7 an Incognito window never shows one",
              popup("Incognito test") is None and "no regular Sumo window" in log_text(),
              f"last wait reason: {last_wait_reason()}")
    except Exception as e:
        check("run", False, repr(e))
    finally:
        if port:
            close(port)
        sumo_cdp.kill_test_chrome()
        feed.srv.shutdown()
    print(f"\n{'FAIL' if failures else 'PASS'}: Sumo notifications ({len(failures)} failure(s)); "
          f"shots in {SHOTS}")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
