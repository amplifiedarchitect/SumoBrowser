#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-sync.py — Sumo Sync desktop to desktop on the test
build, headless: two profiles of one test user-data dir (Default = A, "Profile 1" = B) share
this computer's Sumo Link, as two people's profiles on one PC would. The login entry goes to a
test registry key (--sumo-link-test-run-key), never the real Run key.

  1. turning Sumo Link on in A's card starts the sync chain: A syncs, through sumo-link's port
     on this PC (never the compiled-in address), and sumo-link serves A's chain
  2. B's card offers "Sync this profile"; one click and B is on the same chain; A lists 2 devices
  3. a bookmark, a password and a setting made in A appear in B within 10 s, with no click
  4. sumo-link's sync.db holds none of them in plain text
  5. a change made while B is closed arrives when B opens
  6. an invalid code is refused
  7. "Remove and reset encryption" in A: a new chain; B moves to it by itself; a bookmark made
     after the reset reaches B
  8. removing B from A's device list takes B off the chain

Prints PASS/FAIL lines; exits 1 on any FAIL. Stops every helper it started (matched by the test
profile's path), whatever happens.
"""
import glob
import json
import os
import re
import secrets
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/sync"
PROFILE_WIN = sumo_cdp.win_path(PROFILE) if os.path.isdir(os.path.dirname(PROFILE)) else ""
LOG = sumo_cdp.LOGS + "/sync-test.log"
RUN_KEY = r"Software\SumoSyncTest\Run"
PROFILES = ["Default", "Profile 1"]
TAG = secrets.token_hex(6)
PASSWORD = "Pw-" + secrets.token_hex(8)
SYNC_STATUS = "(document.querySelector('[data-testid=sumo-sync-status]') || {}).textContent || ''"
CLICK_TEXT = ("(t => {{ const b = [...document.querySelectorAll('button')]"
              ".find(x => x.textContent.trim() === t && !x.disabled); b && b.click(); return !!b; }})({})")

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def agent_extension_id():
    return sumo_cdp.agent_extension_id()  # the ID the build used (gn sumo_agent_extension_id)


def ps(command, timeout=60):
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-NonInteractive", "-Command", command],
                       capture_output=True, text=True, timeout=timeout)
    return r.stdout.strip()


def stop_helpers():
    out = ps("Get-CimInstance Win32_Process -Filter \"Name='sumo-link.exe' OR Name='tor.exe'\" | "
             "ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }")
    for line in out.splitlines():
        pid, _, cmd = line.partition("\t")
        if PROFILE_WIN and PROFILE_WIN.lower() in cmd.lower() and pid.strip().isdigit():
            ps(f"Stop-Process -Id {pid.strip()} -Force -ErrorAction SilentlyContinue")


def wait_for(fn, timeout, step=1.0):
    end = time.time() + timeout
    while True:
        v = fn()
        if v or time.time() >= end:
            return v
        time.sleep(step)


HD = sumo_cdp.win_path(sumo_cdp.HERE + "/windows/hidden-desktop.ps1")


def hd(*args):
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", HD, *args],
                       capture_output=True, text=True, timeout=90)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip()[:400])


def launch():
    """Starts the build with both profiles; returns (port, None, {profile: tab}). It runs on the
    invisible desktop, not headless: headless Chromium opens one profile and refuses a second
    launch's --profile-directory. A opens first; B through a second launch, as B's own shortcut
    would open it in the running browser."""
    port = sumo_cdp.free_port(9580)
    exe = f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}\\sumo.exe"
    data = f'"--user-data-dir={PROFILE_WIN}"'
    hd("-Action", "launch", "-Exe", exe, "-ArgList",
       f"{data} --profile-directory=Default --no-first-run --no-default-browser-check --mute-audio "
       f"--remote-debugging-port={port} --remote-allow-origins=* --window-size=1280,900 "
       f"--enable-logging --log-file={sumo_cdp.win_path(LOG)} --sumo-link-test-run-key={RUN_KEY}")
    sumo_cdp.wait_cdp(port)
    hd("-Action", "launch", "-Exe", exe, "-ArgList", f'{data} "--profile-directory=Profile 1" about:blank')
    tabs = {}
    end = time.time() + 60
    while len(tabs) < len(PROFILES) and time.time() < end:
        for t in sumo_cdp.targets(port):
            if t.get("type") != "page" or not t.get("webSocketDebuggerUrl") or t["id"] in tabs.values():
                continue
            name = profile_of(t)
            if name in PROFILES and name not in tabs:
                tabs[name] = t["id"]
        time.sleep(2)
    if len(tabs) < len(PROFILES):
        raise RuntimeError(f"profiles open: {sorted(tabs)}")
    return port, None, {name: Tab(port, tid) for name, tid in tabs.items()}


def profile_of(target):
    """Which profile a tab belongs to, from chrome://version's profile path."""
    pg = sumo_cdp.Cdp(target["webSocketDebuggerUrl"])
    try:
        sumo_cdp.navigate(pg, "chrome://version", settle=3)
        path = sumo_cdp.evaluate(pg, "(document.getElementById('profile_path') || {}).innerText || ''") or ""
        return path.replace("/", "\\").rstrip("\\").rsplit("\\", 1)[-1]
    finally:
        pg.close()


class Tab:
    """One tab of one profile, navigated between the pages the test needs."""

    def __init__(self, port, tid):
        self.port, self.tid, self.url = port, tid, ""
        t = next(x for x in sumo_cdp.targets(port) if x["id"] == tid)
        self.pg = sumo_cdp.Cdp(t["webSocketDebuggerUrl"])

    def go(self, url, settle=5):
        if self.url != url:
            sumo_cdp.navigate(self.pg, url, settle=settle)
            self.pg.call("Page.bringToFront")
            self.url = url
        return self

    def js(self, expr, timeout=90):
        return sumo_cdp.evaluate(self.pg, expr, timeout=timeout)

    def close(self):
        try:
            self.pg.close()
        except Exception:
            pass


def api(name, *args):
    """chrome.sumo.<name>(args) as {v} or {e: lastError}."""
    a = "".join(json.dumps(x) + ", " for x in args)
    return (f"new Promise(r => chrome.sumo.{name}({a}v => r(chrome.runtime.lastError ? "
            "{e: chrome.runtime.lastError.message} : {v})))")


def link(path):
    """sumo-link's control API, from an extension page (the browser publishes port and token)."""
    return f"""(async () => {{
  const g = n => new Promise(r => chrome.sumo.getPref(n, p => r(p ? p.value : null)));
  const port = await g('sumo.link.control_port'), token = await g('sumo.link.control_token');
  if (!port || !token) return null;
  try {{
    const res = await fetch('http://127.0.0.1:' + port + '/control/{path}',
                            {{headers: {{Authorization: 'Bearer ' + token}}}});
    return await res.json();
  }} catch (e) {{ return null; }}
}})()"""


def status(tab):
    return (tab.js(api("getSyncStatus")) or {}).get("v") or {}


def bookmark_js(title):
    return (f"new Promise(r => chrome.bookmarks.create({{parentId: '1', title: {json.dumps(title)}, "
            f"url: 'https://example.com/{title}'}}, b => r(!!b)))")


def has_bookmark_js(title):
    return f"new Promise(r => chrome.bookmarks.search({{title: {json.dumps(title)}}}, x => r(x.length > 0)))"


def timed(fn, timeout):
    """Seconds until fn() is true, or None."""
    t0 = time.time()
    return round(time.time() - t0, 1) if wait_for(fn, timeout, 0.5) else None


def main():
    if not PROFILE_WIN:
        check("run", False, f"no {os.path.dirname(PROFILE)}")
        return
    ext = agent_extension_id()
    settings = f"chrome-extension://{ext}/app.html#/settings/advanced"
    port = proc = None
    tabs = {}
    stop_helpers()
    sumo_cdp.kill_test_chrome()
    sumo_cdp.fresh_profile(PROFILE)
    try:
        port, proc, tabs = launch()
        a, b = tabs["Default"], tabs["Profile 1"]

        # 1. The Link's switch in A starts the chain.
        a.go(settings)
        a.js("document.getElementById('sumo-link-enabled').click(); true")
        synced = wait_for(lambda: a.js(SYNC_STATUS) == "Syncing", 180, 2)
        check("1 turning Sumo Link on starts sync in A", bool(synced), a.js(SYNC_STATUS))
        sa = status(a)
        url = sa.get("serverUrl", "")
        check("1 sync goes to sumo-link's port on this PC",
              url.startswith("http://127.0.0.1:") and not url.startswith("http://127.0.0.1:9/"), url)
        handoff = a.js(link("sync-handoff")) or {}
        check("1 sumo-link serves A's chain, with its seed",
              bool(sa.get("chainId")) and handoff.get("chain_id") == sa.get("chainId")
              and len(handoff.get("seed", "").split()) == 24, f"{sa.get('chainId')} vs {handoff.get('chain_id')}")
        chain1 = sa.get("chainId")

        # 2. B joins with one click.
        b.go(settings)
        offered = wait_for(lambda: b.js(CLICK_TEXT.format(json.dumps("Sync this profile"))), 60, 2)
        check("2 B's card offers 'Sync this profile'", bool(offered), b.js(SYNC_STATUS))
        joined = wait_for(lambda: b.js(SYNC_STATUS) == "Syncing", 90, 2)
        check("2 B syncs on A's chain", bool(joined) and status(b).get("chainId") == chain1, b.js(SYNC_STATUS))
        two = wait_for(lambda: len(status(a).get("devices", [])) == 2, 60, 2)
        check("2 A lists 2 devices", bool(two), str([d.get("name") for d in status(a).get("devices", [])]))

        # 3. A bookmark, a password and a setting, A to B within 10 s.
        title = f"sumo-sync-{TAG}"
        a.js(bookmark_js(title))
        secs = timed(lambda: b.js(has_bookmark_js(title)), 30)
        check("3 a bookmark reaches B within 10 s", secs is not None and secs <= 10, f"{secs} s")

        a.go("chrome://password-manager/passwords")
        b.go("chrome://password-manager/passwords")
        user = f"user-{TAG}"
        added = a.js(f"""chrome.passwordsPrivate.addPassword({{url: 'https://login-{TAG}.example.com',
            username: '{user}', password: '{PASSWORD}', note: '', useAccountStore: false}})
            .then(() => true, e => String(e))""")
        check("3 a password is saved in A", added is True, str(added))
        secs = timed(lambda: b.js(f"chrome.passwordsPrivate.getSavedPasswordList()"
                                  f".then(l => l.some(p => p.username === '{user}'))"), 30)
        check("3 the password reaches B within 10 s", secs is not None and secs <= 10, f"{secs} s")

        a.go("chrome://settings")
        b.go("chrome://settings")
        pref = "browser.show_home_button"
        before = b.js(f"chrome.settingsPrivate.getPref('{pref}').then(p => p.value)")
        a.js(f"chrome.settingsPrivate.setPref('{pref}', {json.dumps(not before)}, '').then(() => true)")
        secs = timed(lambda: b.js(f"chrome.settingsPrivate.getPref('{pref}').then(p => p.value)")
                     == (not before), 30)
        check("3 a setting (show Home button) reaches B within 10 s", secs is not None and secs <= 10, f"{secs} s")

        # 4. sync.db: encrypted blobs only.
        blob = b""
        for f in glob.glob(PROFILE + "/Sumo Link/sync.db*"):
            with open(f, "rb") as fh:
                blob += fh.read()
        leaks = [w for w in (title, PASSWORD, user, f"login-{TAG}") if w.encode() in blob]
        check("4 sync.db holds no plain text of them", bool(blob) and not leaks,
              f"{len(blob)} bytes, found {leaks}")

        # 5. A change while B is closed arrives when B opens.
        b.close()
        b.pg = None
        sumo_cdp.browser(port).call("Target.closeTarget", {"targetId": b.tid})
        time.sleep(10)
        title2 = f"sumo-sync-closed-{TAG}"
        a.go(settings)
        a.js(bookmark_js(title2))
        time.sleep(8)
        for t in tabs.values():
            t.close()
        sumo_cdp.close_browser(port, proc)
        port, proc, tabs = launch()
        a, b = tabs["Default"], tabs["Profile 1"]
        b.go(settings)
        secs = timed(lambda: b.js(has_bookmark_js(title2)), 60)
        check("5 a change made while B was closed arrives when B opens", secs is not None, f"{secs} s")

        # 6. An invalid code is refused.
        r = b.js(api("getSyncChainId", "these are not sync words")) or {}
        check("6 an invalid code is refused", "not a valid sync code" in r.get("e", ""), str(r))

        # 7. Remove and reset encryption.
        a.go(settings)
        wait_for(lambda: a.js(SYNC_STATUS) == "Syncing", 60, 2)
        a.js(CLICK_TEXT.format(json.dumps("Remove and reset encryption")))
        time.sleep(1)
        a.js(CLICK_TEXT.format(json.dumps("Reset")))
        chain2 = wait_for(lambda: (lambda c: c if c and c != chain1 else None)(status(a).get("chainId")), 90, 2)
        check("7 A is on a new chain", bool(chain2))
        served = wait_for(lambda: (a.js(link("sync-handoff")) or {}).get("chain_id") == chain2, 30, 2)
        check("7 sumo-link serves the new chain", bool(served))
        moved = wait_for(lambda: status(b).get("chainId") == chain2 and status(b).get("active"), 180, 3)
        check("7 B moves to the new chain by itself", bool(moved), str(status(b).get("chainId"))[:16])
        check("7 B keeps its data", b.js(has_bookmark_js(title)) is True)
        title3 = f"sumo-sync-reset-{TAG}"
        a.js(bookmark_js(title3))
        secs = timed(lambda: b.js(has_bookmark_js(title3)), 60)
        check("7 a bookmark made after the reset reaches B", secs is not None, f"{secs} s")

        # 8. Removing B takes it off the chain.
        guid = next((d["guid"] for d in status(a).get("devices", []) if not d.get("isCurrentDevice")), "")
        r = a.js(api("removeSyncDevice", guid)) or {}
        check("8 A removes B", r.get("v") is True, str(r))
        off = wait_for(lambda: status(b).get("chainId") == "", 90, 3)
        check("8 B is off the chain", bool(off))
    except Exception as e:
        check("run", False, repr(e))
    finally:
        for t in tabs.values():
            t.close()
        if port:
            sumo_cdp.close_browser(port, proc)
        stop_helpers()
        ps(f"Remove-Item -Path 'HKCU:\\{RUN_KEY.rsplit(chr(92), 1)[0]}' -Recurse -ErrorAction SilentlyContinue")
    print(f"\n{'FAIL' if failures else 'PASS'}: Sumo Sync ({len(failures)} failure(s))")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
