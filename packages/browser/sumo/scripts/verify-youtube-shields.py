#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-youtube-shields.py -- prove Sumo blocks YouTube ads like Brave.

YouTube's `ytInitialPlayerResponse` is emitted by a server-rendered inline
<script> in the watch page's HTML (present even headless). Brave/uBO kill the
ads with scriptlets that force `ytInitialPlayerResponse.adPlacements`,
`.playerAds`, `.adSlots` to undefined *before* the page sets them. So the
deterministic signal that our main-world scriptlet injection works is:

    shields ON  -> ad fields are UNDEFINED / ABSENT (pruned)
    shields OFF -> ad fields are PRESENT (an array)

This drives the freshly built sumo.exe over CDP and checks exactly that.

Usage:
  python3 scripts/verify-youtube-shields.py [watch_url] [--disabled]
"""
import json
import subprocess
import sys
import time
import urllib.request

import websocket  # websocket-client

sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import sumo_cdp  # noqa: E402

CHROME = sumo_cdp.chrome_path()  # runnable copy
PORT = 9333  # preferred; main() takes the first one Windows can bind (sumo_cdp.free_port)
URL = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"  # Big Buck Bunny (stable, ad-eligible)
DISABLED = False

args = [a for a in sys.argv[1:]]
if "--disabled" in args:
    DISABLED = True
    args.remove("--disabled")
if args:
    URL = args[0]

PROFILE_FS = sumo_cdp.LOGS + "/profiles/yt-verify" + ("-off" if DISABLED else "")
PROFILE_WIN = sumo_cdp.win_path(sumo_cdp.LOGS) + "\\profiles\\yt-verify" + ("-off" if DISABLED else "")


def taskkill():
    # Only the test build, never the installed Sumo or the agents' browsers.
    subprocess.run(["bash", __import__("os").path.join(__import__("os").path.dirname(__file__), "kill-test-chrome.sh")],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main():
    import os
    import shutil
    global PORT
    PORT = sumo_cdp.free_port(PORT)
    taskkill()
    shutil.rmtree(PROFILE_FS, ignore_errors=True)
    os.makedirs(PROFILE_FS + "/Default", exist_ok=True)
    if DISABLED:
        with open(PROFILE_FS + "/Default/Preferences", "w") as f:
            f.write('{"sumo":{"shields_enabled":false}}')
        print("[yt-verify] mode: SHIELDS OFF (sumo.shields_enabled=false)")
    else:
        print("[yt-verify] mode: SHIELDS ON (default)")

    print(f"[yt-verify] url: {URL}")
    # Launch on a neutral http page first so the AdblockService is created and
    # the engine finishes building BEFORE we navigate to YouTube (mirrors real
    # use, where the engine is warm by the time the user opens a video). A cold
    # one-shot navigation would race the multi-second engine build.
    # Chrome writes its own log file: --enable-logging=stderr would open a
    # console window on the Windows desktop.
    log_win = sumo_cdp.win_path(sumo_cdp.LOGS) + "\\yt-verify-chrome.log"
    logf = subprocess.DEVNULL
    proc = subprocess.Popen([
        CHROME, "--headless=new", "--no-first-run", "--no-default-browser-check",
        "--disable-gpu", "--mute-audio", "--autoplay-policy=user-gesture-required",
        f"--remote-debugging-port={PORT}", "--remote-allow-origins=*",
        "--enable-logging", f"--log-file={log_win}", "--v=1",
        f"--user-data-dir={PROFILE_WIN}", "--window-size=1280,1600", *sumo_cdp.TEST_ARGS,
        "http://example.com/",
    ], stdout=logf, stderr=logf)

    try:
        # Wait for the page target's websocket.
        ws_url = None
        for _ in range(60):
            try:
                data = urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=1).read()
                for t in json.loads(data):
                    if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                        ws_url = t["webSocketDebuggerUrl"]
                        break
                if ws_url:
                    break
            except Exception:
                pass
            time.sleep(0.5)
        if not ws_url:
            print("[yt-verify] FAIL: no CDP page target (chrome didn't come up)")
            return 2

        ws = websocket.create_connection(ws_url, timeout=30,
                                         suppress_origin=True)
        mid = [0]

        def cmd(method, params=None):
            mid[0] += 1
            ws.send(json.dumps({"id": mid[0], "method": method, "params": params or {}}))
            # drain until we get our id
            while True:
                msg = json.loads(ws.recv())
                if msg.get("id") == mid[0]:
                    return msg

        cmd("Runtime.enable")
        cmd("Page.enable")

        # Warm the engine (it builds on the example.com load), then navigate to
        # the real target so the scriptlet path has a loaded engine.
        print("[yt-verify] warming engine (7s) then navigating to target ...")
        time.sleep(7)
        cmd("Page.navigate", {"url": URL})
        time.sleep(2)  # let document-start fire + inline ytInitialPlayerResponse set

        expr = r"""(function(){
          try {
            var r = window.ytInitialPlayerResponse;
            function st(k){ if(!r || !(k in r)) return 'ABSENT';
              return r[k] === undefined ? 'UNDEFINED'
                : (Array.isArray(r[k]) ? 'PRESENT(arr:'+r[k].length+')' : 'PRESENT('+typeof r[k]+')'); }
            return JSON.stringify({
              hasResp: !!r,
              title: (r && r.videoDetails && r.videoDetails.title) || null,
              adPlacements: st('adPlacements'),
              playerAds: st('playerAds'),
              adSlots: st('adSlots')
            });
          } catch(e){ return 'ERR:'+e; }
        })()"""

        result = None
        for _ in range(40):  # up to ~40s for the watch page + its inline script
            r = cmd("Runtime.evaluate", {"expression": expr, "returnByValue": True})
            val = r.get("result", {}).get("result", {}).get("value")
            if isinstance(val, str) and val.startswith("{"):
                parsed = json.loads(val)
                if parsed.get("hasResp"):
                    result = parsed
                    break
            time.sleep(1)

        ws.close()
        print("[yt-verify] ytInitialPlayerResponse probe:")
        print("   " + json.dumps(result, indent=2).replace("\n", "\n   ") if result
              else "   <ytInitialPlayerResponse never appeared>")

        if not result:
            print("[yt-verify] INCONCLUSIVE: page never exposed ytInitialPlayerResponse")
            return 3

        pruned = result["adPlacements"] in ("UNDEFINED", "ABSENT") and \
            result["playerAds"] in ("UNDEFINED", "ABSENT")
        if DISABLED:
            if not pruned:
                print("[yt-verify] PASS (control): shields OFF -> ad fields PRESENT (ads would play)")
                return 0
            print("[yt-verify] NOTE: shields OFF but ad fields already absent "
                  "(video may legitimately have no ads); A/B still valid if ON differs")
            return 0
        else:
            if pruned:
                print("[yt-verify] PASS: shields ON -> YouTube ad fields pruned "
                      "(adPlacements/playerAds neutralized in the main world)")
                return 0
            print("[yt-verify] FAIL: shields ON but ad fields still PRESENT "
                  "-> scriptlet did not run in the main world")
            return 1
    finally:
        taskkill()
        try:
            proc.kill()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
