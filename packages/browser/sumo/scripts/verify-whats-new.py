#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-whats-new.py — Sumo's own What's New (research/release-plan.md section 7) on the test build, headless,
on a test profile. The build counts a CDP or headless launch as automation; --sumo-force-whats-new makes it count
as a person's launch (except in 5).

  1. a launch after a Sumo feature update (an older version recorded) opens one sumo://whats-new tab: Sumo's page,
     this release's notes on top, no script, nothing loaded from anywhere; the version is recorded
  2. the next launch opens none (the same feature version: a Chromium or patch update never opens it)
  3. a first install (no version recorded) opens none and records the version
  4. the switch off opens none, and still records the version
  5. a launch made for automation (CDP + headless, no test switch) opens none and records nothing
  6. the agents' install (the marker next to sumo.exe) opens none
  7. a launch that opens a link (a URL on the command line) opens none and records nothing

Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import re
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/whats-new"
VERSION_FILE = os.path.join(sumo_cdp.HERE, "../../resources/SUMO_VERSION")
MARKER = f"{sumo_cdp.RUN_DIR}/{sumo_cdp.out_name()}/sumo-agents-install"
FORCE = "--sumo-force-whats-new"
OLD = "0.1"

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def feature_version():
    v = dict(re.findall(r"^SUMO_(MAJOR|MINOR)=(\d+)", open(VERSION_FILE).read(), re.M))
    return f"{v['MAJOR']}.{v['MINOR']}"


def seed(last=None, enabled=None, fresh=False):
    """Write the What's New prefs into the profile's Local State (the browser is closed)."""
    if fresh:
        sumo_cdp.fresh_profile(PROFILE)
    path = PROFILE + "/Local State"
    state = json.load(open(path)) if os.path.exists(path) else {}
    wn = state.setdefault("sumo", {}).setdefault("whats_new", {})
    for key, value in (("last_version", last), ("enabled", enabled)):
        if value is None:
            wn.pop(key, None)
        else:
            wn[key] = value
    json.dump(state, open(path, "w"))


def recorded():
    try:
        return json.load(open(PROFILE + "/Local State"))["sumo"]["whats_new"].get("last_version")
    except (OSError, ValueError, KeyError):
        return None


def run(extra=(), url=None):
    """One launch: the tabs it opened at startup, then a clean close. Returns the page targets' URLs."""
    port = sumo_cdp.free_port(9580)
    args = [sumo_cdp.chrome_path(), "--headless=new", "--mute-audio", "--disable-gpu", "--no-first-run",
            "--no-default-browser-check", f"--remote-debugging-port={port}", "--remote-allow-origins=*",
            f"--user-data-dir={sumo_cdp.win_path(PROFILE)}", "--window-size=1280,900", *extra]
    if url:
        args.append(url)
    proc = subprocess.Popen(args, cwd=sumo_cdp.RUN_DIR, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        sumo_cdp.wait_cdp(port)
        time.sleep(6)
        pages = [t for t in sumo_cdp.targets(port) if t.get("type") == "page"]
        page = None
        wn = [t for t in pages if t.get("url", "").startswith("chrome://whats-new")]
        if wn:
            pg = sumo_cdp.Cdp(wn[0]["webSocketDebuggerUrl"])
            page = sumo_cdp.evaluate(pg, """({
              title: document.title,
              top: (document.querySelector('section.latest h2') || {}).textContent || '',
              scripts: document.scripts.length,
              loaded: performance.getEntriesByType('resource').length,
              text: document.body.innerText.slice(0, 200)})""")
            pg.close()
        return [t.get("url", "") for t in pages], page
    finally:
        sumo_cdp.close_browser(port, proc)


def whats_new(urls):
    return [u for u in urls if u.startswith("chrome://whats-new")]


def main():
    current = feature_version()
    if os.path.exists(MARKER):
        os.remove(MARKER)
    try:
        # 1. After a feature update: one tab, Sumo's page.
        seed(last=OLD, fresh=True)
        urls, page = run([FORCE])
        check("1 after a Sumo feature update: one sumo://whats-new tab", len(whats_new(urls)) == 1, str(urls))
        page = page or {}
        check("1 it is Sumo's page with this release's notes on top",
              page.get("title") == "What's new in Sumo" and page.get("top", "").startswith(f"Sumo {current}"),
              f"{page.get('title')!r} / {page.get('top')!r}")
        check("1 no script, nothing loaded from anywhere", page.get("scripts") == 0 and page.get("loaded") == 0,
              f"scripts {page.get('scripts')}, resources {page.get('loaded')}")
        check("1 the version is recorded", recorded() == current, repr(recorded()))

        # 2. The next launch (the same feature version): none.
        urls, _ = run([FORCE])
        check("2 the next launch opens none (a Chromium or patch update never does)", not whats_new(urls), str(urls))

        # 3. A first install: none, version recorded.
        seed(last=None, fresh=True)
        urls, _ = run([FORCE])
        check("3 a first install opens none and records the version",
              not whats_new(urls) and recorded() == current, f"{urls} {recorded()!r}")

        # 4. The switch off: none, version still recorded.
        seed(last=OLD, enabled=False, fresh=True)
        urls, _ = run([FORCE])
        check("4 the switch off opens none and still records the version",
              not whats_new(urls) and recorded() == current, f"{urls} {recorded()!r}")

        # 5. Automation (CDP + headless, no test switch): none, nothing recorded.
        seed(last=OLD, fresh=True)
        urls, _ = run()
        check("5 an automation launch opens none and records nothing",
              not whats_new(urls) and recorded() == OLD, f"{urls} {recorded()!r}")

        # 6. The agents' install: none.
        with open(MARKER, "w") as f:
            f.write("verify-whats-new.py\n")
        urls, _ = run([FORCE])
        os.remove(MARKER)
        check("6 the agents' install opens none", not whats_new(urls) and recorded() == OLD,
              f"{urls} {recorded()!r}")

        # 7. A launch that opens a link: none, nothing recorded (the person's next launch gets the page).
        urls, _ = run([FORCE], url="about:blank")
        check("7 a launch with a link opens none and records nothing",
              not whats_new(urls) and recorded() == OLD, f"{urls} {recorded()!r}")
    except Exception as e:
        check("run", False, repr(e))
    finally:
        if os.path.exists(MARKER):
            os.remove(MARKER)
        sumo_cdp.kill_test_chrome()
    print(f"\n{'FAIL' if failures else 'PASS'}: What's New ({len(failures)} failure(s))")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
