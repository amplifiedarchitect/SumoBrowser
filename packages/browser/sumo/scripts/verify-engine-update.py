#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-engine-update.py — the assistant's engine updates apart from the browser, on the official build's
runnable copy, headless, on a test profile. The installed Sumo is never touched.

  0. the built chrome.dll holds Sumo's public update key and not upstream's; the updater's source names no key
  1. an archive signed with another key is downloaded and refused: the bundled engine keeps running
  2. an update that needs a newer Sumo is never downloaded
  3. an archive signed with Sumo's key installs with the browser running: the engine runs from the profile's
     .sumo/versions/<version>, and is still there after a restart
  4. an engine that starts but never answers falls back to the bundled one

The newer engines are the staged one with only its version raised (same length), so no second agent build; the broken one
also answers its health check under another address. The feeds are publish_update.py's, served on 127.0.0.1.

  verify-engine-update.py     (needs an official build in the out dir's runnable copy; about 6 minutes)
  SUMO_RUN_DIR=DIR verify-engine-update.py     the files of an unpacked installer instead, in DIR/<out dir>
Prints PASS/FAIL lines; exits 1 on any FAIL."""
import glob
import hashlib
import os
import re
import shutil
import subprocess
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

BR = os.path.normpath(os.path.join(sumo_cdp.HERE, "../.."))
ENGINE = BR + "/resources/binaries/sumo_server/windows-x64"
TEST = sumo_cdp.SUMO + "/build/engine-update-test"
SITE, PROFILE = TEST + "/site", TEST + "/profile"
KEY = sumo_cdp.SUMO + "/sigs/sumo-update-ed25519.key"
OTHER_KEY = TEST + "/keys/other.key"
# The key upstream's updater trusted, by its SHA-256, so that no source of ours names it.
UPSTREAM_KEY_SHA256 = "ea841f16a2e20010753128ed08b5162534986b5bd62e1c4056f2a1b5f1b17869"
RUN_WIN = f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}"
RUN = f"{sumo_cdp.RUN_DIR}/{sumo_cdp.out_name()}"
PUBLISH = ["uv", "run", "python", "sumo/scripts/release/publish_update.py"]
failures, requests = [], []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def publish(*args):
    return subprocess.run([*PUBLISH, *args], cwd=BR, check=True, capture_output=True, text=True).stdout.strip()


def raised_engine(out, current, version, broken=False):
    """The staged engine in out/windows-x64 with its version raised; broken: it answers its health check under another
    address, so Sumo never sees it come up."""
    folder = f"{out}/windows-x64"
    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(ENGINE, folder)
    exe = folder + "/resources/bin/sumo_server.exe"
    data = open(exe, "rb").read()
    assert data.count(current.encode()) == 1 and len(version) == len(current), "the engine names its version once"
    data = data.replace(current.encode(), version.encode())
    if broken:
        assert b'"/system/health"' in data
        data = data.replace(b'"/system/health"', b'"/system/broken"')
    open(exe, "wb").write(data)
    return out


def engine_version():
    return subprocess.run([ENGINE + "/resources/bin/sumo_server.exe", "--version"], capture_output=True,
                          text=True).stdout.strip()


def offer(port, version, key=KEY, lowest=None, broken=False):
    shutil.rmtree(SITE, ignore_errors=True)
    publish("server", "--key", key, "--site", SITE, "--assets", SITE + "/assets", "--assets-url",
            f"http://127.0.0.1:{port}/assets/", "--engines",
            raised_engine(f"{TEST}/engines-{version}", CURRENT, version, broken), "--target", "windows-x64",
            "--version", version, "--min-browser", lowest or BROWSER)
    requests.clear()


def engines():
    """Where the test browser's engine processes run from."""
    out = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command",
                          "Get-CimInstance Win32_Process -Filter \"Name='sumo_server.exe'\" | % { $_.ExecutablePath }"],
                         capture_output=True, text=True).stdout.splitlines()
    mine = (RUN_WIN.lower(), sumo_cdp.win_path(TEST).lower())
    return [p.strip() for p in out if p.strip().lower().startswith(mine)]


def wait_for(what, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if what():
            return True
        time.sleep(3)
    return False


def fetched(part):
    return any(part in r for r in requests)


def bundled():
    return [p for p in engines() if p.lower().startswith(RUN_WIN.lower())]


def downloaded(version):
    return [p for p in engines() if f"\\.sumo\\versions\\{version}\\" in p]


class Browser:
    """The official build on the test profile, reading the local feed."""

    def __init__(self, feed):
        self.port = sumo_cdp.free_port(9480)
        self.proc = sumo_cdp.launch(PROFILE, self.port, first_run=False, log_file=TEST + "/browser.log",
                                    extra=(f"--sumo-server-appcast-url=http://127.0.0.1:{feed}/server/appcast.xml",))

    def __enter__(self):
        sumo_cdp.wait_cdp(self.port, 90)
        return self

    def __exit__(self, *_):
        sumo_cdp.close_browser(self.port, self.proc)
        wait_for(lambda: not engines(), 30)


def browser_version():
    names = glob.glob(RUN + "/*.manifest") + glob.glob(RUN + "/*/*.manifest")
    versions = {m.group(1) for m in (re.search(r"/(\d+\.\d+\.\d+\.\d+)\.manifest$", n) for n in names) if m}
    if len(versions) != 1:
        sys.exit(f"cannot tell which Sumo is in {RUN}: {sorted(versions)}")
    return versions.pop()


def the_keys():
    ours = publish("pubkey", "--key", KEY)
    dll = open((glob.glob(RUN + "/chrome.dll") + glob.glob(f"{RUN}/{BROWSER}/chrome.dll"))[0], "rb").read()
    check("the built browser holds Sumo's public update key", ours.encode() in dll, ours)
    # Every base64 Ed25519 public key in the updater's source would be someone else's: the key comes from the build.
    source = subprocess.run(["grep", "-rhoE", "[A-Za-z0-9+/]{43}=", BR + "/chromium_patches/chrome/browser/sumo/server",
                             BR + "/sumo/overlay/chrome/browser/sumo_update"], capture_output=True, text=True).stdout.split()
    check("no key is written in the engine updater's source", not source, ", ".join(source))
    keys = {m.group() for m in re.finditer(rb"(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{43}=(?![A-Za-z0-9+/=])", dll)}
    check("upstream's old key is not in the built browser",
          UPSTREAM_KEY_SHA256 not in {hashlib.sha256(k).hexdigest() for k in keys}, f"{len(keys)} key-shaped strings read")


def main():
    global CURRENT, BROWSER
    CURRENT = engine_version()
    # The version of the browser under test, never the tree's: that one may be at another release by now.
    BROWSER = browser_version()
    a, release, b, c = BROWSER.split(".")
    next_release = f"{a}.{int(release) + 1}.{b}.{c}"
    major, minor, patch = CURRENT.split(".")
    good, bad = f"{major}.{minor}.{int(patch) + 1}", f"{major}.{minor}.{int(patch) + 2}"
    shutil.rmtree(TEST, ignore_errors=True)
    os.makedirs(SITE)
    publish("keygen", "--key", OTHER_KEY)
    the_keys()

    class Feed(sumo_cdp.http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=SITE, **k)

        def log_message(self, *a):
            requests.append(self.path)

    srv = sumo_cdp.socketserver.ThreadingTCPServer(("127.0.0.1", 0), Feed)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    feed = srv.server_address[1]
    marker = PROFILE + "/.sumo/current_version"
    sumo_cdp.fresh_profile(PROFILE)

    offer(feed, good, key=OTHER_KEY)
    with Browser(feed):
        got = wait_for(lambda: fetched("sumo-server-windows-x64"), 120)
        time.sleep(30)
        check("an engine signed with another key is refused", got and bool(bundled()) and not downloaded(good)
              and not os.path.exists(marker) and not os.path.exists(f"{PROFILE}/.sumo/versions/{good}"),
              f"downloaded: {got}, running: {engines()}")

    offer(feed, good, lowest=next_release)
    with Browser(feed):
        asked = wait_for(lambda: fetched("/server/appcast.xml"), 120)
        time.sleep(20)
        check("an update that needs a newer Sumo is not downloaded",
              asked and not fetched("sumo-server-windows-x64") and bool(bundled()), f"requests: {requests}")

    offer(feed, good)
    with Browser(feed):
        # The updater runs a downloaded engine once to check it, beside the one in use: only the finished swap counts.
        swapped = wait_for(lambda: os.path.exists(marker) and open(marker).read().strip() == good
                           and downloaded(good) and not bundled(), 240)
        check(f"Sumo's own engine {good} installs while the browser runs and replaces the old one", swapped,
              f"running: {engines()}")
        time.sleep(45)
        check(f"{good} then stays up", bool(downloaded(good)) and not bundled(), f"running: {engines()}")
    with Browser(feed):
        check(f"after a restart the engine is {good}", wait_for(lambda: downloaded(good), 90), f"running: {engines()}")

    offer(feed, bad, broken=True)
    with Browser(feed):
        tried = wait_for(lambda: downloaded(bad), 240)
        check(f"an engine that never answers ({bad}) falls back to the bundled one",
              tried and wait_for(lambda: bundled() and not downloaded(bad), 240), f"tried: {tried}, running: {engines()}")
        time.sleep(45)
        check("the bundled engine then stays up", bool(bundled()) and not downloaded(bad), f"running: {engines()}")
    srv.shutdown()
    print("RESULT: " + ("all passed" if not failures else f"{len(failures)} FAILED"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
