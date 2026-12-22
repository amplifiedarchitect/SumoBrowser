#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-update.py — Sumo updates itself, on Windows, end to end, on an invisible desktop.

Needs the official builds N and N+1 (build-sumo-night.sh with SUMO_UPDATE_PAIR=1: <update-test>/release-<n>/
mini_installer.exe) and no Sumo running from %LOCALAPPDATA%\\Sumo\\Application (the install the updater updates).

  1. N's mini_installer installs Sumo N (MAJOR.N.BUILD.PATCH) into %LOCALAPPDATA%\\Sumo\\Application
  2. a local feed (publish_update.py into <update-test>/site, served on 127.0.0.1) offers N+1, a newer agent CRX
     and new filter lists; N starts on a test profile with --sumo-sparkle-url / --sumo-filters-url /
     --sumo-extensions-url pointing at it (each feed still checked against Sumo's keys)
  3. the filter lists update (the profile's SumoShields/filters/manifest.json is the published one)
  4. the agent extension updates (chrome.runtime.requestUpdateCheck finds the newer version)
  5. About offers N+1 and nothing opens or downloads by itself; Update now downloads it with a progress bar, goes on
     when the page is left, and installs it beside the running N; About and the top bar then say to restart
  6. closing Sumo swaps in N+1; the restart is N+1 with the profile, the extension and its data intact

  verify-update.py <release N>      (N+1 = N + 1)
  verify-update.py <release N> --test-copy
      About's update steps only, on the build's run copy (official release N), with nothing installed: the feed's
      installer is a stand-in that writes down its arguments and ends. Up to date, no connection, an update
      waiting, the download with the page left, the installer run, "Relaunch".
Prints PASS/FAIL lines; exits 1 on any FAIL. Leaves Sumo N+1 installed (an update keeps the user's settings).
"""
import functools
import http.server
import json
import os
import shutil
import socketserver
import ssl
import subprocess
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

N = int(sys.argv[1]) if len(sys.argv) > 1 else 1
TEST = os.environ.get("SUMO_UPDATE_TEST", sumo_cdp.SUMO + "/build/update-test")
SITE = TEST + "/site"
PROFILE = TEST + "/profile"
SHOTS = TEST + "/shots"
BR = os.path.normpath(os.path.join(sumo_cdp.HERE, "../.."))
KEY = sumo_cdp.SUMO + "/sigs/sumo-update-ed25519.key"
EXT = sumo_cdp.AGENT_EXTENSION_ID
HD = sumo_cdp.win_path(sumo_cdp.HERE + "/windows/hidden-desktop.ps1")
PS = sumo_cdp.PS
failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def ps(cmd, timeout=120):
    return subprocess.run([PS, "-NoProfile", "-Command", cmd], capture_output=True, text=True,
                          timeout=timeout).stdout.strip()


def hd(*args, timeout=60):
    r = subprocess.run([PS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", HD, *args],
                       capture_output=True, text=True, timeout=timeout)
    return [line for line in r.stdout.splitlines() if line.strip()]


LOCAL = ps("$env:LOCALAPPDATA")
APP_WIN = LOCAL + "\\Sumo\\Application"
APP = subprocess.run(["wslpath", "-u", APP_WIN], capture_output=True, text=True).stdout.strip()
CHROMIUM = open(sumo_cdp.LAYOUT["CHROMIUM_SRC"] + "/chrome/VERSION").read().split()
V = dict(line.split("=") for line in CHROMIUM)
VERSION = {n: f"{V['MAJOR']}.{n}.{V['BUILD']}.{V['PATCH']}" for n in (N, N + 1)}


def app_running():
    return ps(f"(Get-CimInstance Win32_Process -Filter \"Name='sumo.exe'\" | ? {{ $_.ExecutablePath -like "
              f"'{APP_WIN}\\*' }} | measure).Count") not in ("", "0")


def exe_version():
    return ps(f"(Get-Item '{APP_WIN}\\sumo.exe').VersionInfo.ProductVersion")


def serve(directory):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)
    handler.log_message = lambda *a: None
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def serve_https(directory):
    """amplifiedarchitect.com's /sumo/ from the local feed, for the browser's own requests (its extension updater
    asks the address in the agent's manifest): --host-resolver-rules maps the name here, a throwaway certificate."""
    cert = TEST + "/stand-in.pem"
    if not os.path.exists(cert):
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj",
                        "/CN=amplifiedarchitect.com", "-keyout", cert, "-out", cert], check=True, capture_output=True)

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=directory, **k)

        def translate_path(self, path):
            return super().translate_path(path[len("/sumo"):] if path.startswith("/sumo/") else path)

        def log_message(self, *a):
            pass

    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(cert)
    srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def publish(port):
    """The local feed: appcast (N+1's installer), filters, the agent one version up."""
    shutil.rmtree(SITE, ignore_errors=True)
    assets, url = SITE + "/assets", f"http://127.0.0.1:{port}/assets/"
    pub = ["uv", "run", "python", "sumo/scripts/release/publish_update.py"]
    run = functools.partial(subprocess.run, cwd=BR, check=True, capture_output=True, text=True)
    run(pub + ["appcast", "--key", KEY, "--site", SITE, "--assets", assets, "--assets-url", url, "--installer",
               f"{TEST}/release-{N + 1}/mini_installer.exe", "--chromium", f"{V['MAJOR']}.0.{V['BUILD']}.{V['PATCH']}",
               "--release", str(N + 1)])
    run(pub + ["filters", "--key", KEY, "--site", SITE, "--lists", sumo_cdp.LAYOUT["CHROMIUM_SRC"] + "/out/"
               + sumo_cdp.out_name()])
    # The agent, one version up: the built extension with only its version raised, signed with Sumo's key.
    dist = TEST + "/agent-next"
    shutil.rmtree(dist, ignore_errors=True)
    shutil.copytree(BR + "/../agent/apps/app/dist/chrome-mv3", dist)
    manifest = json.load(open(dist + "/manifest.json"))
    major, minor, patch = manifest["version"].split(".")
    nxt = f"{major}.{minor}.{int(patch) + 1}"
    manifest["version"] = nxt
    json.dump(manifest, open(dist + "/manifest.json", "w"))
    run(["bash", "build_sumo_agent.sh", "--sign", dist, TEST + "/agent-next.crx"])
    # The browser downloads the agent itself (https only): from the stand-in for amplifiedarchitect.com.
    run(pub + ["extension", "--site", SITE, "--crx", TEST + "/agent-next.crx", "--id", EXT, "--version", nxt,
               "--min-browser", VERSION[N],
               "--assets", assets, "--assets-url", "https://amplifiedarchitect.com/sumo/assets/"])
    return nxt, json.load(open(SITE + "/filters/manifest.json"))["version"]


def launch(port, feed, https):
    # The browser's feed is given by switch; its other requests (filters, the agent's
    # update manifest at the address its manifest names) go to the stand-in for amplifiedarchitect.com.
    args = (f"--user-data-dir={sumo_cdp.win_path(PROFILE)} --remote-debugging-port={port} --remote-allow-origins=* "
            f"--no-first-run --sumo-sparkle-url=http://127.0.0.1:{feed}/appcast.xml "
            f"--sumo-filters-url=http://127.0.0.1:{feed}/filters/ "
            f'"--host-resolver-rules=MAP amplifiedarchitect.com 127.0.0.1:{https}" --ignore-certificate-errors '
            f"about:blank")
    hd("-Action", "launch", "-Exe", APP_WIN + "\\sumo.exe", "-ArgList", args)
    sumo_cdp.wait_cdp(port, 90)


def ext_eval(port, expr):
    """Evaluate in the agent's service worker."""
    end = time.time() + 60
    while time.time() < end:
        for t in sumo_cdp.targets(port):
            if t.get("type") == "service_worker" and t.get("url", "").startswith(f"chrome-extension://{EXT}/"):
                sw = sumo_cdp.Cdp(t["webSocketDebuggerUrl"])
                try:
                    return sumo_cdp.evaluate(sw, expr)
                finally:
                    sw.close()
        time.sleep(2)
    return None


# The first visible element of a selector, through the shadow roots of the settings page.
FIND = """function find(root, selector) {
  for (const e of root.querySelectorAll('*')) {
    if (e.matches(selector) && !e.hidden && e.getClientRects().length) return e;
    const inner = e.shadowRoot && find(e.shadowRoot, selector);
    if (inner) return inner;
  }
  return null;
}"""


def about_text(pg):
    """What About says about updates."""
    return sumo_cdp.evaluate(pg, f"(({FIND})(document, '#updateStatusMessage') || {{innerText: ''}})"
                                 ".innerText.trim()") or ""


def wait_text(pg, selector, text, timeout):
    end = time.time() + timeout
    while time.time() < end:
        if sumo_cdp.evaluate(pg, f"(({FIND})(document, '{selector}') || {{innerText: ''}}).innerText.trim()") == text:
            return True
        time.sleep(1)
    return False


def updater_windows():
    """Top-level windows with a size that are not the browser's: an update opens none. [(hwnd, w, h, title)]."""
    out = []
    for line in hd("-Action", "list"):
        p = line.split("\t")
        if len(p) >= 3 and p[1] != "Chrome_WidgetWin_1":
            x, y, w, h = (int(v) for v in p[2].split(","))
            if w > 0 and h > 0:
                out.append((int(p[0]), w, h, p[3] if len(p) > 3 else ""))
    return out


def shot(tag):
    d = f"{SHOTS}/{tag}"
    shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d)
    hd("-Action", "shot", "-OutDir", sumo_cdp.win_path(d))
    return d


def close(port):
    try:
        sumo_cdp.browser(port).call("Browser.close")
    except Exception:
        pass
    end = time.time() + 90
    while app_running() and time.time() < end:
        time.sleep(2)


def main():
    for n in (N, N + 1):
        if not os.path.exists(f"{TEST}/release-{n}/mini_installer.exe"):
            sys.exit(f"no {TEST}/release-{n}/mini_installer.exe: build the pair first (SUMO_UPDATE_PAIR=1)")
    if app_running():
        sys.exit(f"a Sumo runs from {APP_WIN}: close it first (the update swaps sumo.exe there)")
    os.makedirs(SITE, exist_ok=True)
    srv, feed = serve(SITE)  # the handler reads SITE per request: publish() may remake the folder
    https_srv, https = serve_https(SITE)
    ext_next, filters_version = publish(feed)

    # 1. install N
    # On the invisible desktop, so nothing of the installer can reach the user's screen; done when it exits.
    pid = hd("-Action", "launch", "-Exe", f"{sumo_cdp.win_path(TEST)}\\release-{N}\\mini_installer.exe",
             "-ArgList", "--do-not-launch-chrome")
    pid = pid[-1].strip() if pid else "0"
    end = time.time() + 600
    while time.time() < end and ps(f"(Get-Process -Id {pid} -ErrorAction SilentlyContinue | measure).Count") != "0":
        time.sleep(3)
    r = subprocess.CompletedProcess([], 0, stdout=f"pid {pid}")
    check(f"1 N's installer installs {VERSION[N]}", exe_version() == VERSION[N],
          f"exit {r.stdout.strip()}, sumo.exe {exe_version()}")

    shutil.rmtree(PROFILE, ignore_errors=True)
    os.makedirs(PROFILE)
    port = sumo_cdp.free_port(9371)
    launch(port, feed, https)
    marker = f"update-test-{int(time.time())}"
    ext_eval(port, f"chrome.storage.local.set({{updateTestMarker: '{marker}'}}).then(() => 1)")

    # 3. filters (first check one minute after the start)
    fm = PROFILE + "/SumoShields/filters/manifest.json"
    end = time.time() + 150
    while time.time() < end and not (os.path.exists(fm) and json.load(open(fm)).get("version") == filters_version):
        time.sleep(5)
    got = json.load(open(fm)).get("version") if os.path.exists(fm) else None
    check("3 the filter lists update from the feed", got == filters_version, f"{got} (published {filters_version})")

    # 4. the agent extension
    status = ext_eval(port, "new Promise(r => chrome.runtime.requestUpdateCheck((s, d) => "
                            "r(s + ' ' + (d && d.version || ''))))")
    check("4 the agent finds its update", bool(status) and status.startswith("update_available")
          and ext_next in status, str(status))
    end, now = time.time() + 120, None
    while time.time() < end and now != ext_next:
        time.sleep(5)
        now = ext_eval(port, "chrome.runtime.getManifest().version")
    check(f"4 the agent updates to {ext_next}", now == ext_next, f"agent {now}")

    # 5. The About page: the update is offered, and nothing opens or downloads until the click; closing the page
    #    leaves the download running; the page says when to restart.
    about = sumo_cdp.page(port)
    about.call("Page.navigate", {"url": "chrome://settings/help"})  # the About page asks for updates
    offer = wait_text(about, "#updateNow", "Update now", 60)
    words = about_text(about)
    check("5 About offers the update", offer and VERSION[N + 1] in words, words)
    time.sleep(5)
    new_dir = f"{APP}/{VERSION[N + 1]}"
    check("5 no window opens and nothing installs by itself", not updater_windows() and not os.path.isdir(new_dir),
          str(updater_windows()))
    shot("available")
    sumo_cdp.evaluate(about, f"({FIND})(document, '#updateNow').click()")
    seen, end = set(), time.time() + 600
    away = False
    while time.time() < end and not os.path.isdir(new_dir):
        if not away:
            seen.add(about_text(about))
            if any(t.startswith("Downloading the update") for t in seen):
                shot("downloading")
                sumo_cdp.navigate(about, "about:blank", settle=1)  # the user leaves the page
                away = True
        time.sleep(0.5)
    check(f"5 Update now installs {VERSION[N + 1]} while N runs", os.path.isdir(new_dir), f"About said {sorted(seen)}")
    check("5 the download went on after the page was left", away and os.path.isdir(new_dir))
    about.call("Page.navigate", {"url": "chrome://settings/help"})
    ready = wait_text(about, "#relaunch", "Relaunch", 240)
    check("5 About says to restart, and no window opened", ready and not updater_windows(), about_text(about))
    shot("ready")
    print(f"INFO the top bar's notice: {SHOTS}/available (Update available), {SHOTS}/ready (Restart to update)",
          flush=True)

    # 6. restart
    close(port)
    time.sleep(10)
    check(f"6 closing Sumo swaps in {VERSION[N + 1]}", exe_version() == VERSION[N + 1], f"sumo.exe {exe_version()}")
    port = sumo_cdp.free_port(9381)
    launch(port, feed, https)
    page = sumo_cdp.page(port)
    sumo_cdp.navigate(page, "chrome://version", settle=3)
    shown = sumo_cdp.evaluate(page, "document.querySelector('#version') && document.querySelector('#version')"
                                    ".innerText")
    kept = ext_eval(port, "chrome.storage.local.get('updateTestMarker').then(v => v.updateTestMarker)")
    version = ext_eval(port, "chrome.runtime.getManifest().version")
    check(f"6 the restart is {VERSION[N + 1]}", bool(shown) and VERSION[N + 1] in shown, str(shown)[:80])
    check("6 the profile, the extension and its data are intact", kept == marker and version == ext_next,
          f"marker {kept}, agent {version}")
    close(port)
    srv.shutdown()
    https_srv.shutdown()
    print("RESULT", "FAIL" if failures else "PASS", flush=True)
    sys.exit(1 if failures else 0)


STAND_IN = r"""
using System; using System.IO;
class P { static int Main(string[] args) {
  File.AppendAllText(@"REPORT", string.Join(" ", args) + "\n"); return 0; } }
"""
CSC = "/mnt/c/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe"


class SlowInstallers(http.server.SimpleHTTPRequestHandler):
    """Installers go out slowly, so the download can be watched and the page left in the middle of it."""

    def log_message(self, *args):
        pass

    def copyfile(self, source, out):
        slow = self.path.endswith(".exe")
        while chunk := source.read(256 * 1024):
            out.write(chunk)
            if slow:
                time.sleep(0.05)


def about_on_test_copy():
    work = TEST + "/about"
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work)
    site, profile, report = work + "/site", work + "/profile", work + "/installer-ran.txt"
    # The stand-in installer: 40 MB (its program, then filler) so the download lasts some seconds.
    open(work + "/standin.cs", "w").write(STAND_IN.replace("REPORT", sumo_cdp.win_path(work) + "\\installer-ran.txt"))
    subprocess.run([CSC, "/nologo", "/target:winexe", "/out:standin.exe", "standin.cs"], cwd=work, check=True,
                   capture_output=True)
    with open(work + "/standin.exe", "ab") as exe:
        exe.write(os.urandom(40 * 1024 * 1024))
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(SlowInstallers, directory=site))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    feed = srv.server_address[1]

    def offer(release):
        shutil.rmtree(site, ignore_errors=True)
        subprocess.run(["uv", "run", "python", "sumo/scripts/release/publish_update.py", "appcast", "--key", KEY,
                        "--site", site, "--assets", site + "/assets", "--assets-url",
                        f"http://127.0.0.1:{feed}/assets/", "--installer", work + "/standin.exe", "--chromium",
                        f"{V['MAJOR']}.0.{V['BUILD']}.{V['PATCH']}", "--release", str(release)],
                       cwd=BR, check=True, capture_output=True, text=True)

    def start(feed_port):
        port = sumo_cdp.free_port(9700)
        args = (f"--user-data-dir={sumo_cdp.win_path(profile)} --remote-debugging-port={port} "
                f"--remote-allow-origins=* --no-first-run --mute-audio "
                f"--sumo-sparkle-url=http://127.0.0.1:{feed_port}/appcast.xml about:blank")
        hd("-Action", "launch", "-Exe", sumo_cdp.win_path(sumo_cdp.chrome_path()), "-ArgList", args)
        sumo_cdp.wait_cdp(port, 90)
        about = sumo_cdp.page(port)
        about.call("Page.navigate", {"url": "chrome://settings/help"})
        return port, about

    def stop(port):
        try:
            sumo_cdp.browser(port).call("Browser.close")
        except Exception:
            pass
        end = time.time() + 60
        while time.time() < end:
            try:
                sumo_cdp.wait_cdp(port, 1)
                time.sleep(1)
            except Exception:
                return

    def button(about):
        return sumo_cdp.evaluate(about, f"(({FIND})(document, '#updateNow') || {{innerText: ''}}).innerText.trim()")

    try:
        # a. the feed offers this very release
        offer(N)
        port, about = start(feed)
        end, words = time.time() + 60, ""
        while time.time() < end and "up to date" not in words:
            time.sleep(1)
            words = about_text(about)
        check("a the same release: About says up to date, with no button", "up to date" in words and not button(about),
              f"{words!r}, button {button(about)!r}")
        stop(port)

        # b. no feed to reach
        port, about = start(sumo_cdp.free_port(9790))
        check("b no connection: About names it and offers Try again", wait_text(about, "#updateNow", "Try again", 60),
              about_text(about))
        stop(port)

        # c. an update is waiting
        offer(N + 1)
        port, about = start(feed)
        offered = wait_text(about, "#updateNow", "Update now", 60)
        words = about_text(about)
        check("c About offers the update", offered and VERSION[N + 1] in words, words)
        time.sleep(5)
        check("c no window opens and nothing downloads by itself", not updater_windows() and not os.path.exists(report),
              str(updater_windows()))
        shot("about-available")

        # d. the click: the download shows its progress, goes on with the page left, and the installer is run
        sumo_cdp.evaluate(about, f"({FIND})(document, '#updateNow').click()")
        seen, away, end = set(), False, time.time() + 180
        while time.time() < end and not os.path.exists(report):
            if not away:
                seen.add(about_text(about))
                if any(t.startswith("Downloading the update") for t in seen):
                    shot("about-downloading")
                    sumo_cdp.navigate(about, "about:blank", settle=1)
                    away = True
            time.sleep(0.3)
        ran = open(report).read().strip() if os.path.exists(report) else ""
        check("d the download shows its progress", any(t.startswith("Downloading the update") for t in seen),
              str(sorted(seen)))
        check("d it went on after the page was left, and the installer was run silently", away and "--silent" in ran,
              f"installer's arguments: {ran!r}")

        # e. About says to restart
        about.call("Page.navigate", {"url": "chrome://settings/help"})
        ready = wait_text(about, "#relaunch", "Relaunch", 120)
        check("e About says to restart, and no window opened", ready and not updater_windows(), about_text(about))
        shot("about-ready")
        print(f"INFO the top bar's notice: {SHOTS}/about-available (Update available), {SHOTS}/about-ready "
              "(Restart to update)", flush=True)
        stop(port)
    finally:
        srv.shutdown()
        subprocess.run(["bash", sumo_cdp.HERE + "/kill-test-chrome.sh"], capture_output=True)
    print("RESULT", "FAIL" if failures else "PASS", flush=True)
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    about_on_test_copy() if "--test-copy" in sys.argv else main()
