#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-mac.py — the checks of a Mac build that need it running, made from here on the Mac named by SUMO_TEST_MAC
(sumo_cdp_mac.py). Headless and muted, its own profile; the login entry goes to a test folder, never ~/Library/LaunchAgents.

  0. no other browser's name in what macOS reads from the app: its property lists, their translations, the AppleScript suite
  1. the version, and a page of the web
  2. the assistant's server answers with the browser connected, and still does 20 s later
  3. the SumoLink switch: sumo-link runs from the app with its data in the profile; the login entry is one LaunchAgent that
     starts this Sumo with no window; switched off, both are gone, also when it had only just been switched on
  4. a start by that entry's command opens no window and keeps running
  5. Tor.openWindow: tor runs from the app and check.torproject.org says IsTor
  6. quitting leaves nothing running
Usage: SUMO_TEST_MAC=mac SUMO_OUT_NAME=Mac160-x64 verify-mac.py   (PASS/FAIL lines, then "N failure(s)")
"""
import json
import os
import plistlib
import re
import shlex
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp
import sumo_cdp_mac as mac

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/mac"
AGENTS = mac.TESTS + "/launch-agents"
TOR_CHECK = "https://check.torproject.org/api/ip"
FRAMEWORK = mac.app() + "/Contents/Frameworks/Sumo Framework.framework/"
failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def running(program=""):
    """The command lines of the build's processes whose program ends in `program`."""
    lines = [" ".join(line.split()) for line in mac.run("ps -axww -o command=").splitlines()]
    return [line for line in lines if line.startswith(mac.app() + "/") and (program + " " in line or line.endswith(program))]


def wait_for(fn, timeout):
    end = time.time() + timeout
    while not (value := fn()) and time.time() < end:
        time.sleep(1)
    return value


def click_link_switch(page):
    sumo_cdp.evaluate(page, "document.getElementById('sumo-link-enabled').click()")


def login_entries():
    return mac.run(f"ls {shlex.quote(AGENTS)}").split()


def windows(port):
    return [t for t in sumo_cdp.targets(port) if t["type"] == "page"]


def check_names():
    files = r"\( -name '*.plist' -o -name 'InfoPlist.strings' -o -name '*.sdef' \)"
    text = mac.run(f"""cd {shlex.quote(mac.app())} && find . {files} -exec sh -c 'plutil -convert xml1 -o - "$1" 2>/dev/null || cat "$1"' _ {{}} ';'""")
    others = sorted(set(re.findall(r"[^<>\n]*\b(?:Chromium|Chrome|BrowserOS)\b[^<>\n]*", text)))
    check("0 the app names no other browser", "Sumo" in text and not others, str(others)[:400])


def check_browser(port):
    want = mac.run(f"defaults read {shlex.quote(mac.app() + '/Contents/Info')} CFBundleShortVersionString").strip()
    version = sumo_cdp.wait_cdp(port)["Browser"]
    check("1 the version", version.endswith(want), f"{version}, the app says {want}")
    page = sumo_cdp.page(port)
    sumo_cdp.navigate(page, "https://example.com/")
    title = sumo_cdp.evaluate(page, "document.title")
    check("1 a page of the web opens", title == "Example Domain", str(title))
    return page


def check_assistant(port):
    key = sumo_cdp.launch_key(port)
    server = sumo_cdp.agent_server_port(key)
    time.sleep(20)
    request = urllib.request.Request(f"http://127.0.0.1:{server}/health", headers={sumo_cdp.LAUNCH_KEY_HEADER: key})
    with urllib.request.urlopen(request, timeout=5) as r:
        health = json.load(r)
    check("2 the assistant's server has the browser", health.get("cdpConnected") is True, json.dumps(health))


def check_link(page):
    """Returns the login entry's command."""
    sumo_cdp.navigate(page, f"chrome-extension://{sumo_cdp.AGENT_EXTENSION_ID}/app.html#/settings/advanced", settle=6)
    check("3 SumoLink is off at first", not running("/sumo-link") and not login_entries(), str(login_entries()))
    click_link_switch(page)
    helper = wait_for(lambda: running("/sumo-link"), 20)
    data = sumo_cdp.win_path(PROFILE)
    check("3 on: sumo-link runs from the app, its data in the profile", len(helper) == 1 and f"--data {data}/Sumo Link" in helper[0],
          str(helper)[:300])
    files = wait_for(login_entries, 10) or []
    entry = plistlib.loads(mac.run(f"cat {shlex.quote(AGENTS)}/*.plist").encode()) if files else {}
    command = entry.get("ProgramArguments", [])
    check("3 on: one login entry, this Sumo with no window", len(files) == 1 and files[0] == entry["Label"] + ".plist" and entry["RunAtLoad"]
          and command == [sumo_cdp.chrome_path(), "--no-startup-window", f"--user-data-dir={data}"], f"{files} {command}")
    look = sumo_cdp.evaluate(page, "[!!document.getElementById('sumo-link-start-switch'), !!document.getElementById('sumo-link-tray-switch')]")
    check("3 the settings show the start switch and no tray switch", look == [True, False], str(look))
    click_link_switch(page)
    check("3 off: both are gone", wait_for(lambda: not running("/sumo-link") and not login_entries(), 20), str(login_entries()))
    click_link_switch(page)
    wait_for(lambda: running("/sumo-link"), 20)
    click_link_switch(page)
    check("3 off while it starts: it ends too", wait_for(lambda: not running("/sumo-link"), 20))
    return command


def check_tor(port):
    browser = sumo_cdp.browser(port)
    opened = browser.call("Tor.openWindow", {"url": TOR_CHECK}, timeout=60)

    def status():
        return browser.call("Tor.getStatus")["status"]

    wait_for(lambda: status()["state"] in ("ready", "failed"), 150)
    check("5 Tor connects", status()["state"] == "ready", json.dumps(status()))
    check("5 tor runs from the app", any(line.startswith(FRAMEWORK) for line in running("/tor")))
    target = next(t for t in sumo_cdp.targets(port) if t["id"] == opened["targetId"])
    page = sumo_cdp.Cdp(target["webSocketDebuggerUrl"], timeout=60)
    sumo_cdp.navigate(page, TOR_CHECK, settle=12)
    body = sumo_cdp.evaluate(page, "document.body.innerText") or ""
    check("5 check.torproject.org says IsTor", '"IsTor":true' in body.replace(" ", ""), body[:200])


def main():
    sumo_cdp.kill_test_chrome()
    sumo_cdp.fresh_profile(PROFILE)
    mac.run(f"rm -rf {shlex.quote(AGENTS)}; mkdir -p {shlex.quote(AGENTS)}")
    check_names()
    port = sumo_cdp.free_port(9620)
    test_entry = [f"--sumo-link-test-run-key={AGENTS}"]
    browser = sumo_cdp.launch(PROFILE, port, extra=test_entry, first_run=False)
    try:
        page = check_browser(port)
        check_assistant(port)
        command = check_link(page)
        sumo_cdp.close_browser(port, browser)

        port = sumo_cdp.free_port(port + 1)
        browser = sumo_cdp.launch(PROFILE, port, extra=[*command[1:2], *test_entry], first_run=False, url=None)
        sumo_cdp.wait_cdp(port)
        time.sleep(15)
        check("4 the login entry's start opens no window and stays", bool(running("/Sumo")) and not windows(port), str(windows(port))[:200])

        check_tor(port)
        sumo_cdp.browser(port).ws.send('{"id": 1, "method": "Browser.close"}')
        check("6 quitting leaves nothing running", wait_for(lambda: not running(), 30), str(running())[:300])
    except Exception as e:  # noqa: BLE001 — any harness error is a failure with its reason
        check("harness", False, f"{type(e).__name__}: {e}")
    finally:
        sumo_cdp.kill_test_chrome()
        browser.wait(timeout=30)
    print(f"{len(failures)} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
