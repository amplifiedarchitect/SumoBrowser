#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-mac-update.py — a release's Mac app updates itself, on the Mac named by SUMO_TEST_MAC (sumo_cdp_mac.py).

The app comes from the release's .dmg. A local feed offers the same .dmg as the next release, signed with Sumo's key, so
each update puts a new copy of the app where the running one was. Muted, its own profile, headless up to the last step:
a headless Sumo doesn't quit when macOS asks it to.

  1. About finds the update, downloads it and asks for the restart
  2. quitting puts the new app in place, its signature intact, and it opens a page
  3. Relaunch in About does the same and starts it again. macOS starts it with the usual profile, so this step is skipped
     when the Mac has one; the one it makes is removed
Usage: SUMO_TEST_MAC=mac verify-mac-update.py <Sumo-<version>-<cpu>.dmg>   (PASS/FAIL lines, then "N failure(s)")
"""
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp
import sumo_cdp_mac as mac

DMG = os.path.abspath(sys.argv[1])
MAJOR, RELEASE, BUILD, PATCH, _, CPU = re.fullmatch(r"Sumo-(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)-(x86_64|arm64)\.dmg", os.path.basename(DMG)).groups()
os.environ["SUMO_OUT_NAME"] = mac.TESTS + "/update"
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/mac-update"
USUAL_PROFILE = '"$HOME/Library/Application Support/Sumo"'
KEY = sumo_cdp.SUMO + "/sigs/sumo-update-ed25519.key"
APP = shlex.quote(mac.app())
FIND = """function find(root, selector) {
  for (const e of root.querySelectorAll('*')) {
    if (e.matches(selector) && !e.hidden && e.getClientRects().length) return e;
    const inner = e.shadowRoot && find(e.shadowRoot, selector);
    if (inner) return inner;
  }
  return null;
}"""
failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def wait_for(fn, timeout):
    end = time.time() + timeout
    while not (value := fn()) and time.time() < end:
        time.sleep(1)
    return value


def started_again():
    """Sumo runs without the test's own arguments."""
    return any(line.startswith(mac.app() + "/Contents/MacOS/") and "--user-data-dir" not in line
               for line in mac.run("ps -axww -o command=").splitlines())


def app_id():
    """Another number once another copy of the app is in its place."""
    return mac.run(f"stat -f %i {APP}/Contents/Info.plist").strip()


def install():
    there = mac.TESTS + "/update.dmg"
    subprocess.run(["rsync", "-a", DMG, f"{mac.MAC}:{there}"], check=True)
    mac.run(f"""m=$(mktemp -d /tmp/sumo-dmg.XXXX) && hdiutil attach -nobrowse -readonly -mountpoint "$m" {shlex.quote(there)}
        rm -rf {APP}; mkdir -p {shlex.quote(os.path.dirname(mac.app()))}; ditto "$m/Sumo.app" {APP}; hdiutil detach "$m"; rmdir "$m" """)


def feed():
    """The address of a feed that offers the .dmg as the next release."""
    site = tempfile.mkdtemp(prefix="sumo-mac-feed-")
    server, port = mac.serve(site)
    subprocess.run(["uv", "run", "python", "sumo/scripts/release/publish_update.py", "appcast", "--key", KEY, "--site", site,
                    "--assets", site, "--assets-url", f"http://127.0.0.1:{port}/", "--installer", DMG,
                    "--chromium", f"{MAJOR}.0.{BUILD}.{PATCH}", "--release", str(int(RELEASE) + 1), "--platform", "mac",
                    "--arch", {"x86_64": "x64", "arm64": "arm64"}[CPU]],
                   cwd=os.path.join(sumo_cdp.HERE, "../.."), check=True, capture_output=True)
    name = next(f for f in os.listdir(site) if f.startswith("appcast"))
    return f"http://127.0.0.1:{port}/{name}"


def ready_to_restart(address, window=False):
    """A Sumo whose About page has the update ready: (its port, the process, the page)."""
    port = sumo_cdp.free_port(9640)
    browser = sumo_cdp.launch(PROFILE, port, extra=[f"--sumo-sparkle-url={address}"], first_run=False, window=window)
    sumo_cdp.wait_cdp(port)
    page = sumo_cdp.page(port)
    sumo_cdp.navigate(page, "chrome://settings/help", settle=3)

    def shown(selector):
        return sumo_cdp.evaluate(page, f"(({FIND})(document, '{selector}') || {{innerText: ''}}).innerText.trim()")

    seen = []

    def ready():
        if (text := shown("#updateStatusMessage")) and text not in seen:
            seen.append(text)
        return shown("#relaunch")

    check("1 About downloads the update and asks for the restart", bool(wait_for(ready, 300)), " | ".join(seen)[-300:])
    return port, browser, page


def check_new_app(step, old):
    check(f"{step} another copy of the app is in its place", bool(wait_for(lambda: app_id() not in ("", old), 90)))
    signature = mac.run(f"codesign --verify --deep --strict {APP} 2>&1 && spctl -a -vv {APP} 2>&1")
    check(f"{step} its signature is intact", "source=Notarized Developer ID" in signature, signature.strip()[-200:])


def main():
    sumo_cdp.kill_test_chrome()
    sumo_cdp.fresh_profile(PROFILE)
    install()
    address = feed()
    browser = None
    try:
        old = app_id()
        port, browser, _ = ready_to_restart(address)
        sumo_cdp.close_browser(port, browser)
        check_new_app(2, old)
        port = sumo_cdp.free_port(9660)
        browser = sumo_cdp.launch(PROFILE, port, first_run=False)
        sumo_cdp.wait_cdp(port)
        page = sumo_cdp.page(port)
        sumo_cdp.navigate(page, "https://example.com/")
        check("2 the new app opens a page", sumo_cdp.evaluate(page, "document.title") == "Example Domain")
        sumo_cdp.close_browser(port, browser)

        if mac.run(f"ls {USUAL_PROFILE}/'Local State'").strip():
            print("SKIP 3 Relaunch: this Mac has a Sumo profile")
        else:
            old = app_id()
            port, browser, page = ready_to_restart(address, window=True)
            sumo_cdp.evaluate(page, f"({FIND})(document, '#relaunch').click()")
            check_new_app(3, old)
            check("3 Sumo starts again by itself", bool(wait_for(started_again, 60)))
            sumo_cdp.kill_test_chrome()
            time.sleep(2)
            mac.run(f"rm -rf {USUAL_PROFILE}")
    except Exception as e:  # noqa: BLE001 — any harness error is a failure with its reason
        check("harness", False, f"{type(e).__name__}: {e}")
    finally:
        sumo_cdp.kill_test_chrome()
        if browser:
            browser.wait(timeout=30)
    print(f"{len(failures)} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
