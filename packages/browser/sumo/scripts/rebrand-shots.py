#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""rebrand-shots.py: headless screenshots of every Sumo page a user sees first, plus a
text scan of each for BrowserOS (rename plan tier 1).

Launches the test build's runnable copy ($SUMO_RUN_DIR/<out dir>/sumo.exe) headless
and muted on a FRESH scratch profile, so first run and onboarding happen, then over CDP:
the onboarding page and its steps, the agent's new tab, side panel and app pages,
chrome://sumo routes and Settings > About. Each page: a PNG and its visible text
(shadow DOM included, plus image alt/title attributes) checked for BrowserOS.

Usage: python3 rebrand-shots.py [out-dir-name]     (default $SUMO_OUT_NAME)
Output: $SUMO_LOGS/rebrand-shots/<name>.png, report.txt; exit 1 if any page names BrowserOS.
Stops only the test build's own processes (kill-test-chrome.sh).
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request

import websocket  # websocket-client

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

OUT_NAME = sys.argv[1] if len(sys.argv) > 1 else sumo_cdp.out_name()
CHROME = sumo_cdp.chrome_path(OUT_NAME)
PROFILE_FS = sumo_cdp.LOGS + "/profiles/rebrand-test"
SHOTS = sumo_cdp.LOGS + "/rebrand-shots"
os.makedirs(PROFILE_FS, exist_ok=True)
os.makedirs(SHOTS, exist_ok=True)
PROFILE_WIN = sumo_cdp.win_path(PROFILE_FS)
LOG_WIN = sumo_cdp.win_path(SHOTS) + "\\chrome.log"
PORT = 9341
EXT = f"chrome-extension://{sumo_cdp.AGENT_EXTENSION_ID}"
BAD = re.compile(r"BrowserOS|Browser OS|BrowserClaw|browseros\.com", re.I)
HERE = os.path.dirname(os.path.abspath(__file__))

PAGES = [  # (name, url, width, height)
    ("onboarding-1-welcome", "chrome://sumo-onboarding/", 1280, 800),
    ("newtab", "chrome://newtab/", 1280, 800),
    ("app-home", f"{EXT}/app.html#/home", 1280, 800),
    ("sidepanel", f"{EXT}/sidepanel.html", 420, 800),
    ("settings-ai", f"{EXT}/app.html#/settings/ai", 1280, 800),
    ("settings-chat", f"{EXT}/app.html#/settings/chat", 1280, 800),
    ("settings-mcp", f"{EXT}/app.html#/settings/mcp", 1280, 800),
    ("settings-customization", f"{EXT}/app.html#/settings/customization", 1280, 800),
    ("settings-advanced", f"{EXT}/app.html#/settings/advanced", 1280, 800),
    ("connect-apps", f"{EXT}/app.html#/connect-apps", 1280, 800),
    ("scheduled", f"{EXT}/app.html#/scheduled", 1280, 800),
    ("agents", f"{EXT}/app.html#/agents", 1280, 800),
    ("app-onboarding-ai", f"{EXT}/app.html#/onboarding/ai", 1280, 800),
    ("sumo-settings", "chrome://sumo/settings", 1280, 800),
    ("sumo-mcp", "chrome://sumo/mcp", 1280, 800),
    ("sumo-onboarding", "chrome://sumo/onboarding", 1280, 800),
    ("chrome-settings-about", "chrome://settings/help", 1280, 800),
]

# Visible text of the whole page: light DOM, every open shadow root, same-origin iframes,
# plus the attributes people read (alt, title, placeholder, aria-label).
TEXT_JS = r"""
(() => {
  const out = [document.title];
  const walk = (root) => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = w.currentNode; n; n = w.nextNode()) {
      if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) out.push(t); continue; }
      if (['SCRIPT', 'STYLE', 'TEMPLATE'].includes(n.tagName)) continue;
      for (const a of ['alt', 'title', 'placeholder', 'aria-label']) {
        const v = n.getAttribute && n.getAttribute(a); if (v) out.push(`[${a}] ${v}`);
      }
      if (n.shadowRoot) walk(n.shadowRoot);
      if (n.tagName === 'IFRAME') { try { walk(n.contentDocument); } catch (e) {} }
    }
  };
  walk(document);
  return out.join('\n');
})()
"""


class Tab:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30, suppress_origin=True)
        self.n = 0

    def call(self, method, **params):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.n:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})

    def eval(self, expr):
        r = self.call("Runtime.evaluate", expression=expr, returnByValue=True, awaitPromise=True)
        return r.get("result", {}).get("value")


def http(path, method="GET", parse=True):
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", method=method)
    with urllib.request.urlopen(req, timeout=5) as r:
        body = r.read()
    return json.loads(body or b"null") if parse else body


def kill_test_chrome():
    subprocess.run(["bash", os.path.join(HERE, "kill-test-chrome.sh"), OUT_NAME],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def shoot(tab, name, w, h, report):
    tab.call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False)
    time.sleep(1.5)
    png = tab.call("Page.captureScreenshot", format="png")["data"]
    path = f"{SHOTS}/{name}.png"
    with open(path, "wb") as f:
        f.write(base64.b64decode(png))
    text = tab.eval(TEXT_JS) or ""
    url = tab.eval("location.href") or "?"
    with open(f"{SHOTS}/{name}.txt", "w") as f:
        f.write(f"{url}\n\n{text}\n")
    hits = sorted({m.group(0) for m in BAD.finditer(text)})
    lines = [l for l in text.splitlines() if BAD.search(l)]
    report.append((name, url, hits, lines[:5]))
    print(f"[shots] {name}: {url}  {'BrowserOS FOUND: ' + ' | '.join(lines[:3]) if hits else 'clean'}",
          flush=True)


def open_page(url):
    t = http(f"/json/new?{urllib.parse.quote(url, safe='')}", method="PUT")
    tab = Tab(t["webSocketDebuggerUrl"])
    tab.call("Page.enable")
    tab.call("Runtime.enable")
    return t, tab


def main():
    os.makedirs(SHOTS, exist_ok=True)
    for f in os.listdir(SHOTS):
        if f.endswith((".png", ".txt")):
            os.remove(os.path.join(SHOTS, f))
    kill_test_chrome()
    shutil.rmtree(PROFILE_FS, ignore_errors=True)
    # Fresh profile, no --no-first-run: first run and onboarding behave as for a new user.
    subprocess.Popen([
        CHROME, "--headless=new", "--mute-audio", "--autoplay-policy=user-gesture-required",
        "--no-default-browser-check", f"--remote-debugging-port={PORT}", "--remote-allow-origins=*",
        "--enable-logging", f"--log-file={LOG_WIN}", f"--user-data-dir={PROFILE_WIN}",
        "--window-size=1280,800", "--hide-scrollbars",
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=sumo_cdp.RUN_DIR)
    report = []
    try:
        for _ in range(60):
            try:
                print(f"[shots] browser: {http('/json/version')['Browser']}", flush=True)
                break
            except Exception:
                time.sleep(1)
        else:
            sys.exit("[shots] FAIL: no CDP answer")
        time.sleep(12)  # component extension install + first-run tabs
        first = [(t.get("type"), t.get("url")) for t in http("/json/list")]
        print(f"[shots] targets after first start: {first}", flush=True)
        with open(f"{SHOTS}/first-run-targets.txt", "w") as f:
            f.write("\n".join(f"{a}\t{b}" for a, b in first) + "\n")
        for name, url, w, h in PAGES:
            try:
                t, tab = open_page(url)
                time.sleep(6 if "onboarding" in name or name == "newtab" else 4)
                shoot(tab, name, w, h, report)
                if name == "onboarding-1-welcome":
                    for step, label in (("onboarding-2-import", "Get started"),
                                        ("onboarding-3-agent", "Skip")):
                        clicked = tab.eval(
                            "(() => { const b = [...document.querySelectorAll('button')].find("
                            f"x => x.innerText.trim().startsWith({json.dumps(label)})); "
                            "if (b) { b.click(); return b.innerText.trim(); } "
                            "return [...document.querySelectorAll('button')].map(x => x.innerText.trim()).join(' | '); })()")
                        print(f"[shots]   click {label!r}: {clicked}", flush=True)
                        time.sleep(3)
                        shoot(tab, step, w, h, report)
                tab.ws.close()
                http(f"/json/close/{t['id']}", parse=False)
            except Exception as e:
                print(f"[shots] {name}: ERROR {e}", flush=True)
                report.append((name, url, ["ERROR"], [str(e)]))
    finally:
        kill_test_chrome()
    bad = [r for r in report if r[2] and r[2] != ["ERROR"]]
    with open(f"{SHOTS}/report.txt", "w") as f:
        for name, url, hits, lines in report:
            f.write(f"{name}\t{url}\t{'FOUND ' + ','.join(hits) if hits else 'clean'}\n")
            for l in lines:
                f.write(f"    {l}\n")
    print(f"[shots] {len(report)} pages, {len(bad)} with BrowserOS text; {SHOTS}/report.txt")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
