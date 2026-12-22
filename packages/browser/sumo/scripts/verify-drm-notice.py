#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-drm-notice.py — the DRM notice and the Google component updates switch, end to end.

Headless, muted, fresh profile, its own net-log. Phase 1 (defaults): a local page asks
for Widevine (navigator.requestMediaKeySystemAccess('com.widevine.alpha')), which
fails because component updates are off; the browser must show the DRM notice
(chrome log "sumo_drm: notice shown") and its button must open Settings > Advanced
at the switch (--sumo-drm-notice-test-accept presses it; a new tab with the setting
must appear, its card highlighted). No Google host may be contacted.
Phase 2 (switch on, no restart): the script clicks the switch on that settings page;
the component updater must contact Google only after that, Widevine must install,
and the same page must then get Widevine after a reload (no notice again).

Screenshots and logs: logs/drm-notice/. Exit 0 = all PASS.
  python3 scripts/verify-drm-notice.py [--phase1-only]
"""
import base64
import json
import os
import re
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp as cdp  # noqa: E402

import importlib.util  # noqa: E402

# net-audit.py is a script (dash in the name): load it by path for its helpers.
_spec = importlib.util.spec_from_file_location(
    "net_audit", os.path.join(os.path.dirname(os.path.abspath(__file__)), "net-audit.py"))
net_audit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(net_audit)

OUT_DIR = cdp.LOGS + "/drm-notice"
PROFILE = cdp.LOGS + "/profiles/drm-notice"
PORT = 9343
SETTING_FRAGMENT = "app.html#/settings/advanced?highlight=google-component-updates"
NOTICE_TEXT = ("This video requires DRM (Google component updates), which is off by default "
               "to protect your privacy. To watch, turn it on in Settings > Advanced.")

FAILS = []


def check(ok, what):
    print(f"{'PASS' if ok else 'FAIL'} {what}")
    if not ok:
        FAILS.append(what)
    return ok


def shot(pg, name):
    # A background tab draws no frames (the notice's button opens a foreground tab).
    pg.call("Page.bringToFront")
    time.sleep(1)
    data = pg.call("Page.captureScreenshot", {"format": "png"}, timeout=30).get("data")
    if data:
        path = f"{OUT_DIR}/{name}.png"
        open(path, "wb").write(base64.b64decode(data))
        print(f"INFO screenshot {path}")


def page_for(port, fragment, timeout=20):
    """The tab whose real location holds `fragment` (Sumo may show extension pages
    under a virtual chrome:// URL, so ask each page for location.href)."""
    end = time.time() + timeout
    while time.time() < end:
        for t in cdp.targets(port):
            if t.get("type") != "page" or not t.get("webSocketDebuggerUrl"):
                continue
            if fragment in t.get("url", ""):
                return t
            try:
                c = cdp.Cdp(t["webSocketDebuggerUrl"], timeout=5)
                href = cdp.evaluate(c, "location.href", timeout=5) or ""
                c.close()
            except Exception:
                continue
            if fragment in href:
                return t
        time.sleep(1)
    return None


def drm_state(pg):
    return cdp.evaluate(pg, "document.getElementById('r') && document.getElementById('r').textContent")


def main():
    global PORT
    phase1_only = "--phase1-only" in sys.argv
    PORT = cdp.free_port(PORT)
    os.makedirs(OUT_DIR, exist_ok=True)
    netlog = OUT_DIR + "/netlog.json"
    chrome_log = OUT_DIR + "/chrome.log"
    for f in (netlog, chrome_log):
        if os.path.exists(f):
            os.remove(f)
    cdp.kill_test_chrome()
    cdp.fresh_profile(PROFILE)
    www = tempfile.mkdtemp(prefix="sumo-drm-")
    open(www + "/drm.html", "w").write(net_audit.DRM_PAGE)
    srv, port = cdp.serve(www)
    drm_url = f"http://127.0.0.1:{port}/drm.html"

    proc = cdp.launch(PROFILE, PORT, first_run=False, log_file=chrome_log,
                      extra=["--sumo-drm-notice-test-accept",
                             f"--log-net-log={cdp.win_path(netlog)}", "--net-log-capture-mode=Default"])
    toggle_ms = None
    try:
        cdp.wait_cdp(PORT)
        pg = cdp.page(PORT)
        time.sleep(8)                       # let the bundled agent extension install
        # --- phase 1: defaults ------------------------------------------------------
        cdp.navigate(pg, drm_url, settle=6)
        state = drm_state(pg)
        check(state == "widevine: NotSupportedError", f"Widevine unavailable by default (page: {state})")
        shot(pg, "1-drm-page-default")
        log = open(chrome_log, encoding="utf-8", errors="replace").read() if os.path.exists(chrome_log) else ""
        check("sumo_drm: notice shown for " + drm_url in log, "DRM notice shown in that tab (chrome log)")
        m = re.search(r"sumo_drm: notice accepted, opened (\S+)", log)
        check(bool(m) and m.group(1).endswith(SETTING_FRAGMENT),
              f"notice button opens {m.group(1) if m else 'nothing'}")
        tab = page_for(PORT, SETTING_FRAGMENT)
        check(tab is not None, "a new tab shows Settings > Advanced at the switch")
        settings = None
        if tab:
            settings = cdp.Cdp(tab["webSocketDebuggerUrl"])
            settings.call("Page.enable")
            info = None
            for _ in range(15):
                info = cdp.evaluate(settings, """(() => {
                  const card = document.getElementById('google-component-updates');
                  const sw = document.getElementById('component-updates-enabled');
                  const label = document.querySelector('label[for=component-updates-enabled]');
                  if (!card || !sw) return null;
                  const r = card.getBoundingClientRect();
                  return {label: label && label.textContent.trim(), checked: sw.getAttribute('aria-checked'),
                          highlighted: card.className.includes('ring-2'),
                          visible: r.top >= 0 && r.bottom <= innerHeight};
                })()""")
                if info:
                    break
                time.sleep(1)
            check(bool(info) and info["label"] == "Google component updates",
                  f"setting named as in the notice: {info and info['label']!r}")
            check(bool(info) and info["checked"] == "false", f"switch off by default ({info and info['checked']})")
            check(bool(info) and info["highlighted"] and info["visible"],
                  f"card highlighted and scrolled into view ({info})")
            time.sleep(1)
            shot(settings, "2-settings-advanced-from-notice")
        if phase1_only or not settings:
            return finish(proc, srv, netlog, None)

        # --- phase 2: turn the switch on in the UI, no restart -----------------------
        toggle_ms = time.time() * 1000
        cdp.evaluate(settings, "document.getElementById('component-updates-enabled').click()")
        time.sleep(2)
        checked = cdp.evaluate(settings, "document.getElementById('component-updates-enabled').getAttribute('aria-checked')")
        check(checked == "true", f"switch turned on in Settings > Advanced ({checked})")
        shot(settings, "3-settings-switch-on")
        got = None
        t0 = time.time()
        while time.time() - t0 < 240:
            time.sleep(10)
            pg.call("Page.reload")
            time.sleep(5)
            got = drm_state(pg)
            if got == "widevine: available":
                break
        took = int(time.time() - t0)
        check(got == "widevine: available", f"Widevine available after a reload, {took} s after the switch (page: {got})")
        shot(pg, "4-drm-page-switch-on")
        widevine_dir = os.path.isdir(PROFILE + "/WidevineCdm")
        check(widevine_dir, "Widevine installed in the profile (WidevineCdm)")
        log = open(chrome_log, encoding="utf-8", errors="replace").read()
        check(log.count("sumo_drm: notice shown") == 1, "no second notice once Widevine is there")
    except Exception as e:  # harness trouble: still stop the browser and report
        import traceback
        traceback.print_exc()
        check(False, f"harness: {e!r}")
    return finish(proc, srv, netlog, toggle_ms)


def finish(proc, srv, netlog, toggle_ms):
    cdp.close_browser(PORT, proc)
    srv.shutdown()
    d = net_audit.load_netlog(netlog)
    ev_names = {v: k for k, v in d["constants"]["logEventTypes"].items()}
    offset = float(d["constants"].get("timeTickOffset", 0))
    names = net_audit.annotation_names()
    before, after = set(), set()
    for ev in d["events"]:
        if ev_names.get(ev["type"]) != "REQUEST_ALIVE":
            continue
        url = (ev.get("params") or {}).get("url", "")
        host = net_audit.host_of(url) if url.startswith("http") else ""
        if not host or not net_audit.is_google(host):
            continue
        t = float(ev["time"]) + offset
        ann = names.get((ev.get("params") or {}).get("traffic_annotation"), "?")
        (after if toggle_ms and t >= toggle_ms else before).add(f"{host} ({ann})")
    check(not before, f"no Google host before the switch: {sorted(before) or 'none'}")
    if toggle_ms:
        check(any("update_client" in h for h in after),
              f"component updater ran after the switch: {sorted(after) or 'nothing'}")
    print(f"verify-drm-notice: {len(FAILS)} failure(s)")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
