#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""shields-toolbar-shots.py — screenshots of the Shields button and its panel on the
test build's real window, which headless mode cannot render. The browser runs on a
separate, invisible Windows desktop (scripts/windows/hidden-desktop.ps1): nothing
appears on the user's screen, no taskbar button, no focus change.

  1. a local test page with three blocked ad URLs: the button shows the wrestler and "3"
  2. click the button: the panel ("Shields for this site", the count, the settings link)
  3. click the panel's switch: the page reloads, the button turns grey (Shields off)
  4. the site setting is remembered (Shields CDP domain)

Writes PNGs to logs/shields-shots/ and prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import subprocess
import sys
import tempfile
import time

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

SHOTS = sumo_cdp.LOGS + "/shields-shots"
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/shields-shots"
HD = sumo_cdp.win_path(sumo_cdp.HERE + "/windows/hidden-desktop.ps1")
PAGE = """<!doctype html><title>Sumo Shields</title>
<img src="https://example.com/banner_ads/sumo-test-1.png">
<img src="https://example.com/banner_ads/sumo-test-2.gif">
<img src="https://example.com/banner_ads/sumo-test-3.jpg">
<h1 style="font-family:sans-serif">Shields test page</h1>"""

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def hd(*args, timeout=60):
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", HD,
                        *args], capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip()[:400])
    return [line for line in r.stdout.splitlines() if line.strip()]


def shot(tag):
    """PNG of every visible test-build window; returns [(path_fs, hwnd, w, h)]."""
    os.makedirs(f"{SHOTS}/{tag}", exist_ok=True)
    out_win = sumo_cdp.win_path(f"{SHOTS}/{tag}")
    for f in os.listdir(f"{SHOTS}/{tag}"):
        os.remove(f"{SHOTS}/{tag}/{f}")
    res = []
    for line in hd("-Action", "shot", "-OutDir", out_win):
        path, hwnd = line.split("\t")
        fs = f"{SHOTS}/{tag}/" + path.split("\\")[-1]
        w, h = Image.open(fs).size
        res.append((fs, int(hwnd), w, h))
    return res


TOOLBAR = slice(42, 84)  # the toolbar row (address bar) in a 1200x800 window


def orange(img):
    """Mask of the wrestler's warm skin pixels in the toolbar rows (the #9 wrestler, Skin is
    what still reads at 16 px; its navy belt and blue headband are a few pixels)."""
    a = np.asarray(img.convert("RGB")).astype(int)[TOOLBAR]
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    return (r > 150) & (r - b > 50) & (g > 90) & (g < r - 25)


def new_orange_center(img, baseline):
    """Centre of orange pixels in img that the baseline (no Shields button) lacks:
    the Chat and Assistant icons are orange too, the button is the difference."""
    diff = orange(img) & ~orange(baseline)
    ys, xs = np.nonzero(diff)
    if len(xs) < 6:
        return None
    # The address bar's text leaves warm anti-aliasing fringes too, spread along the URL (they pulled the
    # centre into the empty address bar): the button is the densest compact group (icon + badge, <= 40 px wide).
    o = np.argsort(xs, kind="stable")
    xs, ys = xs[o], ys[o]
    cut = np.nonzero(np.diff(xs) > 8)[0] + 1
    groups = [(gx, gy) for gx, gy in zip(np.split(xs, cut), np.split(ys, cut))
              if len(gx) >= 6 and gx.max() - gx.min() <= 40]
    if not groups:
        return None
    gx, gy = max(groups, key=lambda g: len(g[0]))
    return int(gx.mean()), int(gy.mean()) + TOOLBAR.start, len(gx)


def main():
    os.makedirs(SHOTS, exist_ok=True)
    site_dir = tempfile.mkdtemp(prefix="shields-shots-")
    with open(os.path.join(site_dir, "index.html"), "w") as f:
        f.write(PAGE)
    srv, http_port = sumo_cdp.serve(site_dir)
    url = f"http://127.0.0.1:{http_port}/index.html"
    sumo_cdp.fresh_profile(PROFILE)
    port = sumo_cdp.free_port(9480)
    exe = f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}\\sumo.exe"
    args = (f"--user-data-dir={sumo_cdp.win_path(PROFILE)} --no-first-run --no-default-browser-check "
            f"--mute-audio --remote-debugging-port={port} --remote-allow-origins=* "
            f"--window-size=1200,800 --window-position=0,0 --enable-logging "
            f"--log-file={sumo_cdp.win_path(sumo_cdp.LOGS + '/shields-shots.log')} chrome://version")
    try:
        sumo_cdp.kill_test_chrome()
        hd("-Action", "launch", "-Exe", exe, "-ArgList", args)
        b = sumo_cdp.browser(port)
        time.sleep(8)
        # Baseline: a chrome:// page has no Shields button.
        baseline = Image.open(max(shot("0-baseline"), key=lambda s: s[2] * s[3])[0])
        # Our tab (a new profile may also open the agent's onboarding tab): load the
        # test page in it and bring it to the front.
        tab = next(x for x in sumo_cdp.targets(port) if x.get("type") == "page")
        sumo_cdp.navigate(sumo_cdp.Cdp(tab["webSocketDebuggerUrl"]), url, settle=6)
        b.call("Target.activateTarget", {"targetId": tab["id"]})
        time.sleep(3)

        main_win = max(shot("1-loaded"), key=lambda s: s[2] * s[3])
        img = Image.open(main_win[0])
        w = img.size[0]
        found = new_orange_center(img, baseline)
        check("1 Shields button with the wrestler in the address bar", found is not None,
              str(found))
        if not found:
            return
        bx, by, _ = found
        t = [x for x in sumo_cdp.targets(port) if x["url"].startswith("http://127.0.0.1")][0]
        s = b.call("Shields.getStatus", {"targetId": t["id"]})["status"]
        check("1 page count is 3", s.get("blockedCount") == 3, json.dumps(s))
        img.crop((max(0, bx - 220), 30, min(w, bx + 160), 100)).resize((760, 140)).save(
            f"{SHOTS}/1-button-zoom.png")

        hd("-Action", "click", "-Hwnd", str(main_win[1]), "-X", str(bx), "-Y", str(by))
        time.sleep(2)
        wins = shot("2-panel")
        bubbles = [s for s in wins if s[1] != main_win[1] and s[2] < 600]
        check("2 clicking the button opens the panel", bool(bubbles),
              ", ".join(f"{s[2]}x{s[3]}" for s in wins))
        if bubbles:
            bub = bubbles[0]
            bimg = np.asarray(Image.open(bub[0]).convert("RGB")).astype(int)
            # The switches: bright controls at the right end of their rows, under the
            # title's close button: Shields for the site, then its four protections.
            bh, bw = bimg.shape[:2]
            x0 = int(bw * 0.7)
            bright = bimg[:, x0:].sum(axis=2) > 450
            runs, start, prev = [], None, None
            for y in np.nonzero(bright.sum(axis=1) > 2)[0]:
                if start is not None and y - prev > 3:
                    runs.append((start, prev))
                    start = None
                if start is None:
                    start = y
                prev = y
            if start is not None:
                runs.append((start, prev))
            # A switch is ~16 px tall; a line of text reaching the column (the blocked
            # count) is ~10 px, so only rows of 12 px or more are switches.
            runs = [r for r in runs if r[1] - r[0] >= 12]
            check("2 panel has its five switches", len(runs) >= 5, f"rows {runs}")
            xs = ys = np.array([])
            if len(runs) >= 5:
                top, bottom = runs[-5]
                ys, xs = np.nonzero(bright[top:bottom + 1])
                xs = xs + x0
                ys = ys + top
            if len(xs) > 20:
                hd("-Action", "click", "-Hwnd", str(bub[1]), "-X", str(int(xs.mean())),
                   "-Y", str(int(ys.mean())))
                time.sleep(6)
                shot("3-off")
                s = b.call("Shields.getStatus", {"targetId": t["id"]})["status"]
                check("3 switch off: site setting saved, nothing blocked after reload",
                      not s["enabled"] and s["siteOverride"] and s.get("blockedCount") == 0,
                      json.dumps(s))
                main3 = max(shot("3-off"), key=lambda s: s[2] * s[3])
                img3 = Image.open(main3[0])
                left = orange(img3)[:, max(0, bx - 16):bx + 16].sum()
                check("3 button is grey (no orange left)", left < 6, f"{left} px")
                img3.crop((max(0, bx - 220), 30, min(w, bx + 160), 100)).resize((760, 140)).save(
                    f"{SHOTS}/3-button-zoom.png")
        b.call("Shields.setSiteEnabled", {"url": url, "enabled": True})
    except Exception as e:
        check("run", False, repr(e))
    finally:
        try:
            bb = sumo_cdp.browser(port)
            bb.ws.send(json.dumps({"id": 1, "method": "Browser.close"}))
            bb.close()
        except Exception:
            pass
        time.sleep(4)
        sumo_cdp.kill_test_chrome()
        srv.shutdown()
    print(f"\n{'FAIL' if failures else 'PASS'}: Shields toolbar ({len(failures)} failure(s)); "
          f"shots in {SHOTS}")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
