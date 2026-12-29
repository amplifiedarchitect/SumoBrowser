#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-engine-update.py — the assistant's updates apart from the browser: a few MB of Sumo's own code per data
folder, run by the installed program. On the official build's runnable copy, headless, on throwaway data folders that
are deleted at the end. The installed Sumo is never touched.

  keys      the built chrome.dll holds Sumo's public update key and not upstream's; the updater's source names no key
  signed    an update signed with another key, and one changed after it was signed, are refused
  waits     an update that needs a newer Sumo, or a newer runtime, is never downloaded
  installs  an update installs while Sumo is open, stays after a restart, and is replaced by the next one; a damaged
            one falls back to the installed assistant; the whole program is never fetched
  silent    an update that starts but never answers falls back to the installed assistant
  older     a data folder of an older Sumo, with a whole program in it: that one runs, its code alone takes its place
  left      downloads older than the installed assistant are removed

The newer versions are the staged one with only its version raised, so no second build; the silent one also answers its
health check under another address. The feeds are publish_update.py's, served on 127.0.0.1.

  verify-engine-update.py [part ...]     (needs an official build in the out dir's runnable copy; about 4 minutes)
  verify-engine-update.py --linux DIR [part ...]     the same with a Linux Sumo (its out dir, or an unpacked package)
  SUMO_RUN_DIR=DIR verify-engine-update.py     the files of an unpacked installer instead, in DIR/<out dir>
Prints PASS/FAIL lines; exits 1 on any FAIL."""
import argparse
import concurrent.futures
import glob
import gzip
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
STAGED = BR + "/resources/binaries/sumo_server"
KEY = sumo_cdp.SUMO + "/sigs/sumo-update-ed25519.key"
# The key upstream's updater trusted, by its SHA-256, so that no source of ours names it.
UPSTREAM_KEY_SHA256 = "ea841f16a2e20010753128ed08b5162534986b5bd62e1c4056f2a1b5f1b17869"
PUBLISH = ["uv", "run", "python", "sumo/scripts/release/publish_update.py"]
CODE = "code/resources/server.code.gz"
MAX_MB = 10
AT_ONCE = 4
failures, requests, folders = [], [], {}


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + str(detail) if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def publish(*args):
    r = subprocess.run([*PUBLISH, *args], cwd=BR, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"publish_update.py {args[0]}: {(r.stderr or r.stdout)[-400:]}")
    return r.stdout.strip()


def wait_for(what, seconds, step=2):
    end = time.time() + seconds
    while time.time() < end:
        if what():
            return True
        time.sleep(step)
    return False


# --- the updates on offer -----------------------------------------------------
def raised(version, silent=False):
    """The staged assistant with its version raised (same length), both ways it is offered."""
    out = f"{TEST}/assistants/{version}"
    for part in (TARGET, "code"):
        shutil.copytree(f"{STAGED}/{part}", f"{out}/{part}")
    for path, read, write in ((SUMO.server, open, open), (CODE, gzip.open, gzip.open)):
        with read(f"{out}/{path}", "rb") as f:
            data = f.read()
        assert data.count(CURRENT.encode()) == 1 and len(version) == len(CURRENT), f"{path} names its version once"
        data = data.replace(CURRENT.encode(), version.encode())
        if silent:
            assert b'"/system/health"' in data
            data = data.replace(b'"/system/health"', b'"/system/broken"')
        with write(f"{out}/{path}", "wb") as f:
            f.write(data)
    return out


def offer(name, version, engines, key=KEY, lowest=None):
    folder = f"{FEEDS}/{name}"
    publish("server", "--key", key, "--site", folder, "--assets", folder + "/assets", "--assets-url",
            f"http://127.0.0.1:{FEED}/{name}/assets/", "--engines", engines, "--target", TARGET,
            "--version", version, "--min-browser", lowest or BROWSER)
    return folder


def prepare():
    a, release, b, c = BROWSER.split(".")
    good, after, silent = (raised(v, v == SILENT) for v in (GOOD, NEXT, SILENT))
    newer_runtime = f"{TEST}/assistants/newer-runtime"
    os.makedirs(newer_runtime)
    os.symlink(f"{good}/{TARGET}", f"{newer_runtime}/{TARGET}")
    shutil.copytree(good + "/code", newer_runtime + "/code")
    open(newer_runtime + "/code/resources/bun_version.txt", "w").write("9.0.0\n")
    with concurrent.futures.ThreadPoolExecutor(AT_ONCE) as pool:
        todo = [pool.submit(offer, *args) for args in (
            ("other-key", GOOD, good, OTHER_KEY), ("changed", GOOD, good),
            ("newer-sumo", GOOD, good, KEY, f"{a}.{int(release) + 1}.{b}.{c}"), ("newer-runtime", GOOD, newer_runtime),
            ("good", GOOD, good), ("next", NEXT, after), ("silent", SILENT, silent), ("nothing-new", CURRENT, STAGED))]
        for t in todo:
            t.result()
    archive = f"{FEEDS}/changed/assets/sumo-server-code-{GOOD}.zip"
    data = bytearray(open(archive, "rb").read())
    data[len(data) // 2] ^= 1
    open(archive, "wb").write(data)


# --- one data folder ----------------------------------------------------------
class Folder:
    """A throwaway data folder and the Sumo that runs on it."""

    def __init__(self, name):
        self.name, self.profile, self.own = name, f"{TEST}/{name}/profile", f"{TEST}/{name}/profile/.sumo"
        sumo_cdp.fresh_profile(self.profile)
        os.makedirs(f"{TEST}/{name}/assistant")
        folders[name] = self
        self.starts = 0

    def sumo(self, feed):
        self.feed = feed
        return self

    def __enter__(self):
        self.starts += 1
        self.seen = len(requests)
        with launching:                       # one free port at a time
            self.port = SUMO.free_port(9480 + 20 * list(folders).index(self.name))
            self.proc = SUMO.start(self.profile, self.port, (
                f"--sumo-server-appcast-url=http://127.0.0.1:{FEED}/{self.feed}/server/appcast.xml",),
                f"{TEST}/{self.name}/assistant", f"{TEST}/{self.name}/browser-{self.starts}.log")
            sumo_cdp.wait_cdp(self.port, 90)
        return self

    def __exit__(self, *_):
        if not SUMO.close(self.port, self.proc, self.profile):
            check(f"{self.name}: the assistant ends with its Sumo", False, self.running())

    def running(self):
        """The versions its assistant's programs run: None is the installed one's own."""
        return processes.of(self.profile)

    def runs(self, version, seconds=90):
        return wait_for(lambda: self.running() == [version], seconds)

    def fetched(self, part):
        return any(part in r for r in requests[self.seen:] if r.startswith(f"/{self.feed}/"))

    def marker(self, name="code_version"):
        path = f"{self.own}/{name}"
        return open(path).read().strip() if os.path.exists(path) else None

    def downloads(self):
        return sorted(p[len(self.own) + 1:] for kind in ("code", "versions") for p in glob.glob(f"{self.own}/{kind}/*"))

    def mb(self):
        return round(sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(self.own) for f in fs
                         if os.path.exists(os.path.join(d, f))) / 1e6, 2)

    def small(self, when):
        check(f"{self.name}: under {MAX_MB} MB {when}", self.mb() < MAX_MB, f"{self.mb()} MB, {self.downloads()}")


class Processes(threading.Thread):
    """One look at the running programs for every part."""

    def __init__(self):
        super().__init__(daemon=True)
        self.now, self.stop = {}, False

    def run(self):
        while not self.stop:
            self.now = SUMO.engines(*[f.profile for f in list(folders.values())]) if folders else {}
            self.looks = getattr(self, "looks", 0) + 1
            time.sleep(1)

    def of(self, profile):
        looks = self.looks                    # never an answer from before the question
        while self.looks < looks + 2:
            time.sleep(0.2)
        return [version for version, _ in self.now.get(profile, [])]


# --- the parts ----------------------------------------------------------------
def signed():
    f = Folder("signed")
    for feed, what in (("other-key", "signed with another key"), ("changed", "changed after it was signed")):
        with f.sumo(feed):
            got = wait_for(lambda: f.fetched("sumo-server-code"), 90)
            time.sleep(15)
            check(f"signed: an update {what} is refused", got and f.running() == [None] and not f.downloads()
                  and not f.marker(), f"downloaded: {got}, running: {f.running()}, kept: {f.downloads()}")


def waits():
    f = Folder("waits")
    for feed, what in (("newer-sumo", "Sumo"), ("newer-runtime", "runtime")):
        with f.sumo(feed):
            asked = wait_for(lambda: f.fetched("/server/appcast.xml"), 90)
            time.sleep(12)
            check(f"waits: an update that needs a newer {what} is not downloaded", asked and not f.fetched("/assets/")
                  and f.runs(None), f"asked: {asked}, running: {f.running()}")


def installs():
    f = Folder("installs")
    with f.sumo("good"):
        check(f"installs: {GOOD} takes over while Sumo is open", f.runs(GOOD, 180) and f.marker() == GOOD, f.running())
        time.sleep(35)                        # past the next health check
        check(f"installs: {GOOD} then stays up", f.running() == [GOOD], f.running())
        check("installs: only the small file was fetched", f.fetched("sumo-server-code") and not f.fetched(f"sumo-server-{TARGET}"))
        f.small("after an update")
    with f.sumo("good"):
        check(f"installs: after a restart it is {GOOD}", f.runs(GOOD), f.running())
        f.small("after a restart")
    with f.sumo("next"):
        check(f"installs: {NEXT} replaces {GOOD}", f.runs(NEXT, 180), f.running())
        check(f"installs: {GOOD} is then removed", wait_for(lambda: f.downloads() == [f"code/{NEXT}"], 60), f.downloads())
        f.small("after a second update")
    code = f"{f.own}/{CODE.replace('code/', f'code/{NEXT}/', 1)}"
    data = bytearray(open(code, "rb").read())
    data[len(data) // 2] ^= 1
    open(code, "wb").write(data)
    with f.sumo("nothing-new"):
        check("installs: a damaged update falls back to the installed assistant", f.runs(None), f.running())
        time.sleep(35)
        check("installs: the installed one then stays up", f.running() == [None], f.running())


def silent():
    f = Folder("silent")
    with f.sumo("silent"):
        tried = wait_for(lambda: SILENT in f.running(), 180)
        check("silent: an update that never answers falls back to the installed assistant", tried and f.runs(None, 240),
              f"tried: {tried}, running: {f.running()}")
        time.sleep(35)
        check("silent: the installed one then stays up", f.running() == [None], f.running())
        f.small("after a failed update")


def older():
    f = Folder("older")
    shutil.copytree(f"{TEST}/assistants/{GOOD}/{TARGET}", f"{f.own}/versions/{GOOD}")
    shutil.copytree(f"{STAGED}/{TARGET}", f"{f.own}/versions/0.0.1")
    open(f.own + "/current_version", "w").write(GOOD)
    before = f.mb()
    with f.sumo("good"):
        check("older: an older Sumo's newer program still runs", f.runs(GOOD), f.running())
        check("older: its code alone is then downloaded", wait_for(lambda: f.marker() == GOOD, 120), f.downloads())
    with f.sumo("good"):
        check("older: the code alone runs from the next start", f.runs(GOOD), f.running())
        check("older: the whole programs are removed", wait_for(
            lambda: f.downloads() == [f"code/{GOOD}"] and not f.marker("current_version"), 60), f.downloads())
        f.small(f"where it was {before} MB")


def left():
    f = Folder("left")
    old = "0.0.1"
    shutil.copytree(f"{STAGED}/{TARGET}", f"{f.own}/versions/{old}")
    shutil.copytree(f"{STAGED}/code", f"{f.own}/code/{old}")
    for name in ("current_version", "code_version"):
        open(f"{f.own}/{name}", "w").write(old)
    before = f.mb()
    with f.sumo("nothing-new"):
        check("left: the installed assistant runs, not the older download", f.runs(None), f.running())
        check("left: the older downloads are removed", wait_for(
            lambda: not f.downloads() and not f.marker() and not f.marker("current_version"), 60),
            f"{f.downloads()}, {before} MB -> {f.mb()} MB")


def keys():
    ours = publish("pubkey", "--key", KEY)
    run = SUMO.folder
    program = [SUMO.program] if SUMO.linux else glob.glob(run + "/chrome.dll") + glob.glob(f"{run}/{BROWSER}/chrome.dll")
    dll = open(program[0], "rb").read()
    check("keys: the built browser holds Sumo's public update key", ours.encode() in dll, ours)
    # Every base64 Ed25519 public key in the updater's source would be someone else's: the key comes from the build.
    source = subprocess.run(["grep", "-rhoE", "[A-Za-z0-9+/]{43}=", BR + "/chromium_patches/chrome/browser/sumo/server",
                             BR + "/sumo/overlay/chrome/browser/sumo_update"], capture_output=True, text=True).stdout.split()
    check("keys: none is written in the updater's source", not source, ", ".join(source))
    found = {m.group() for m in re.finditer(rb"(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{43}=(?![A-Za-z0-9+/=])", dll)}
    check("keys: upstream's old key is not in the built browser",
          UPSTREAM_KEY_SHA256 not in {hashlib.sha256(k).hexdigest() for k in found}, f"{len(found)} key-shaped strings read")


PARTS = {p.__name__: p for p in (installs, silent, older, signed, waits, left, keys)}


# --- the run --------------------------------------------------------------------
def browser_version():
    if SUMO.linux:
        return re.search(r"\d+(\.\d+){3}", subprocess.run([SUMO.program, "--version"], capture_output=True, text=True).stdout)[0]
    RUN = SUMO.folder
    names = glob.glob(RUN + "/*.manifest") + glob.glob(RUN + "/*/*.manifest")
    versions = {m.group(1) for m in (re.search(r"/(\d+\.\d+\.\d+\.\d+)\.manifest$", n) for n in names) if m}
    if len(versions) != 1:
        sys.exit(f"cannot tell which Sumo is in {RUN}: {sorted(versions)}")
    return versions.pop()


def version_of(program):
    return subprocess.run([program, "--version"], capture_output=True, text=True).stdout.strip()


class Feed(sumo_cdp.http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=FEEDS, **k)

    def log_message(self, *a):
        requests.append(self.path)


def part(name):
    try:
        PARTS[name]()
    except Exception as e:
        check(f"{name}: runs to its end", False, f"{type(e).__name__}: {e}")


def main():
    global CURRENT, BROWSER, GOOD, NEXT, SILENT, FEED, SUMO, TARGET, TEST, FEEDS, OTHER_KEY, launching, processes
    ap = argparse.ArgumentParser()
    ap.add_argument("--linux", metavar="DIR")
    ap.add_argument("parts", nargs="*")
    args = ap.parse_args()
    SUMO = sumo_cdp.Unpacked(args.linux, bool(args.linux))
    TARGET = SUMO.server.split("/")[0]
    TEST = SUMO.test_folder("engine-update-test")
    FEEDS, OTHER_KEY = TEST + "/feeds", TEST + "/keys/other.key"
    names = args.parts or list(PARTS)
    if unknown := set(names) - set(PARTS):
        sys.exit(f"no such part: {', '.join(unknown)} (there are {', '.join(PARTS)})")
    # The versions of what is under test, never the tree's: that one may be at another release by now.
    BROWSER, CURRENT = browser_version(), version_of(f"{STAGED}/{SUMO.server}")
    installed = version_of(glob.glob(f"{SUMO.folder}/**/SumoServer/default/resources/bin/{os.path.basename(SUMO.server)}", recursive=True)[0])
    if installed != CURRENT:
        sys.exit(f"the build holds assistant {installed}, the staged one is {CURRENT}: build the browser again")
    major, minor, patch = CURRENT.split(".")
    GOOD, NEXT, SILENT = (f"{major}.{minor}.{int(patch) + n}" for n in (1, 2, 3))
    os.makedirs(FEEDS)
    started = time.time()
    srv = sumo_cdp.socketserver.ThreadingTCPServer(("127.0.0.1", 0), Feed)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    FEED, launching, processes = srv.server_address[1], threading.Lock(), Processes()
    processes.looks = 0
    try:
        if set(names) != {"keys"}:
            publish("keygen", "--key", OTHER_KEY)
            prepare()
            print(f"Sumo {BROWSER}, assistant {CURRENT}; the updates are ready ({time.time() - started:.0f} s)", flush=True)
        processes.start()
        with concurrent.futures.ThreadPoolExecutor(AT_ONCE) as pool:
            list(pool.map(part, names))
    finally:
        processes.stop = True
        if not SUMO.linux:
            sumo_cdp.kill_test_chrome()
        srv.shutdown()
        if not failures:
            time.sleep(2)
            shutil.rmtree(TEST, ignore_errors=True)
    print(f"{'PASS all' if not failures else f'FAIL {len(failures)} (kept: {TEST})'} in {time.time() - started:.0f} s")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
