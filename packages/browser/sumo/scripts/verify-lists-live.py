#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-lists-live.py: an installed official Sumo takes the published Shields lists by itself, and only signed ones.

  python3 verify-lists-live.py --old DIR --new DIR [--exe PATH] [--gz]
  python3 verify-lists-live.py --old DIR --new DIR --before-publish   4 and 5 only: a Sumo people have takes a set not live yet

--old: a set with its manifest.json, older than the published one (what a user has today). --new: the published set
(filter-lists.py keeps it in build/filters/live). --exe: default the installed Sumo, run headless with a profile of
its own; the installed one's own windows and profile are never touched, and only the browser started here is closed.
  1. the profile holds the old lists; an address only the new lists block (found by comparing the two) loads
  2. about a minute later Sumo has fetched the published set from the live server (the profile's manifest is the live one)
  3. the same address is blocked, a plain one beside it still loads
  4. a feed with a newer version whose manifest was changed after signing: Sumo asks for it and keeps the lists it has
  5. --new from a feed on this PC: taken whole. --gz (release 6 and later): only the gzipped files were downloaded
The three browsers (1 to 3, 4, 5) run at the same time: each waits a minute for Sumo's first check.
The address goes to this PC (--host-resolver-rules): nothing reaches its real owner.
Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import argparse
import functools
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

LIVE = "https://amplifiedarchitect.com/sumo/filters/manifest.json"
PROFILES = sumo_cdp.SUMO + "/build/test-profiles/lists-"
LOGS = sumo_cdp.LOGS + "/verify-lists-"
CHECKER = os.path.expanduser("~/.cache/sumo-filter-lists/target/release/engine-check")
GIF = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"
LISTS = ("sumo_filters.txt", "sumo_scriptlets.txt", "sumo_resources.json")
PLAIN = "plain.example.com"                     # IANA's example domain: on no list

failures = []
asked = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        asked.append(self.path)
        if self.path.startswith("/sumo-probe.gif"):
            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.send_header("Content-Length", str(len(GIF)))
            self.end_headers()
            self.wfile.write(GIF)
        else:
            super().do_GET()

    def log_message(self, *a):
        pass


def version(folder):
    try:
        with open(folder + "/manifest.json") as f:
            return json.load(f)["version"]
    except (OSError, ValueError, KeyError):
        return None


def newly_blocked(old, new):
    """A domain the engine blocks with the new lists and not with the old ones."""
    def domains(folder):
        with open(folder + "/sumo_filters.txt", encoding="utf-8") as f:
            return set(re.findall(r"^\|\|([a-z0-9-]+\.(?:com|net|org))\^$", f.read(), re.M))
    candidates = sorted(domains(new) - domains(old))[:400]
    cases = {"block": [[f"http://{d}/sumo-probe.gif", "http://127.0.0.1/", "image"] for d in candidates], "allow": [], "scripts": {}}
    with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
        json.dump(cases, f)
        f.flush()
        passed = [json.loads(subprocess.run([CHECKER, folder, f.name], capture_output=True, check=True).stdout)["wrong"]
                  for folder in (old, new)]
    not_old, not_new = ({re.search(r"http://([^/]+)/", w)[1] for w in wrong} for wrong in passed)
    return next((d for d in candidates if d in not_old and d not in not_new), None)


def installed_exe():
    out = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", "\"$env:LOCALAPPDATA\\Sumo\\Application\\sumo.exe\""],
                         capture_output=True, text=True, cwd="/mnt/c").stdout.strip()
    return subprocess.run(["wslpath", "-u", out], capture_output=True, text=True, check=True).stdout.strip()


class Run:
    """The installed browser, headless, on the test profile holding the old lists."""

    def __init__(self, name, port, exe, old, args):
        profile, self.log_file = PROFILES + name, f"{LOGS}{name}.log"
        sumo_cdp.fresh_profile(profile, preferences={"sumo": {"shields": {"https_upgrade": False}}})
        self.lists = profile + "/SumoShields/filters"
        shutil.copytree(old, self.lists)
        if os.path.exists(self.log_file):
            os.remove(self.log_file)
        self.port = sumo_cdp.free_port(port)
        self.proc = subprocess.Popen(
            [exe, "--headless=new", "--mute-audio", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
             "--autoplay-policy=user-gesture-required", f"--remote-debugging-port={self.port}", "--remote-allow-origins=*",
             f"--user-data-dir={sumo_cdp.win_path(profile)}", "--enable-logging", f"--log-file={sumo_cdp.win_path(self.log_file)}",
             *args, "about:blank"], cwd=os.path.dirname(exe), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL)
        sumo_cdp.wait_cdp(self.port, 90)
        self.page = sumo_cdp.page(self.port)

    def images(self, url):
        sumo_cdp.navigate(self.page, url, settle=5)
        return sumo_cdp.evaluate(self.page, "Object.fromEntries([...document.images].map(i => [i.id, i.naturalWidth > 0]))")

    def log(self):
        with open(self.log_file, encoding="utf-8", errors="replace") as f:
            return f.read()

    def close(self):
        """Only this browser, through its own debugging port."""
        try:
            self.page.close()
            sumo_cdp.browser(self.port).call("Browser.close")
        except Exception:
            pass
        try:
            self.proc.wait(timeout=60)
        except subprocess.TimeoutExpired:
            check("the test browser closed", False)
        time.sleep(3)


def wait(done, seconds):
    end = time.time() + seconds
    while not done() and time.time() < end:
        time.sleep(2)


def takes_live(run, old, live, domain, page):
    """1 to 3: the live server."""
    time.sleep(8)                                # the engine reads the lists
    got = run.images(page)
    check(f"1 with the old lists {domain} loads", got == {"new": True, "plain": True}, json.dumps(got))
    wait(lambda: version(run.lists) == live, 240)
    check("2 Sumo took the published set from the live server", version(run.lists) == live, f"{old} -> {version(run.lists)}")
    time.sleep(10)                               # the engine reads the new lists
    got = run.images(page)
    check(f"3 {domain} is blocked now, the plain address is not", got == {"new": False, "plain": True}, json.dumps(got))


def refuses_changed(run, old):
    wait(lambda: "/changed/manifest.json.sig" in asked, 150)
    time.sleep(15)
    got = [p for p in asked if p.startswith("/changed/")]
    check("4 Sumo asked the changed feed", "/changed/manifest.json.sig" in got, str(got[:4]))
    check("4 refused: the lists it had stay, none downloaded", version(run.lists) == old and len(got) == 2, f"{version(run.lists)}, asked {got}")
    check("4 its log says why", "filter manifest signature invalid" in run.log())


def takes_feed(run, new, gz):
    wait(lambda: version(run.lists) == version(new), 150)
    got = [os.path.basename(p) for p in asked if p.startswith("/set/") and "manifest" not in p]
    same = version(run.lists) == version(new) and all(
        open(f"{run.lists}/{n}", "rb").read() == open(f"{new}/{n}", "rb").read() for n in LISTS)
    check("5 the set from this PC's feed is in place, every list byte for byte", same, f"{version(run.lists)}, downloaded {got}")
    if gz:
        check("5 only the gzipped files were downloaded", sorted(got) == sorted(n + ".gz" for n in LISTS), str(got))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--old", required=True)
    ap.add_argument("--new", required=True)
    ap.add_argument("--exe")
    ap.add_argument("--gz", action="store_true")
    ap.add_argument("--before-publish", action="store_true")
    a = ap.parse_args()
    exe = a.exe or installed_exe()
    print(f"INFO {exe}", flush=True)
    old, domain, live = version(a.old), None, None
    if not a.before_publish:
        with urllib.request.urlopen(LIVE, timeout=30) as r:
            live = json.load(r)["version"]
        check("--new is the published set and newer than --old", version(a.new) == live and old < live, f"{old} -> {version(a.new)}, live {live}")
        domain = newly_blocked(a.old, a.new)
        check("the new lists block an address the old ones let through", domain is not None, str(domain))
        if failures:
            return 1

    site = tempfile.mkdtemp(prefix="lists-live-")
    with open(site + "/index.html", "w") as f:
        f.write(f"<!doctype html><title>Sumo lists test</title><img id=new src='http://{domain}/sumo-probe.gif'>"
                f"<img id=plain src='http://{PLAIN}/sumo-probe.gif'>")
    shutil.copytree(a.new, site + "/set")
    shutil.copytree(a.new, site + "/changed")    # its version raised after it was signed: the signature no longer fits
    with open(site + "/changed/manifest.json") as f:
        m = json.load(f)
    m["version"] = str(int(m["version"]) + 1000000)
    with open(site + "/changed/manifest.json", "w") as f:
        json.dump(m, f)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=site))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    here = f"http://127.0.0.1:{srv.server_address[1]}"
    hosts = f"--host-resolver-rules=MAP {domain} {here[7:]}, MAP {PLAIN} {here[7:]}"
    jobs = [("changed", [f"--sumo-filters-url={here}/changed/"], lambda r: refuses_changed(r, old)),
            ("feed", [f"--sumo-filters-url={here}/set/"], lambda r: takes_feed(r, a.new, a.gz))]
    if domain:
        jobs.append(("live", [hosts], lambda r: takes_live(r, old, live, domain, here + "/index.html")))

    def go(job, port):
        name, args, test = job
        try:
            r = Run(name, port, exe, a.old, args)
            try:
                test(r)
            finally:
                r.close()
        except Exception as e:                   # one browser that fails is a failure, not a missing line
            check(f"{name}: the test ran to its end", False, repr(e))

    threads = [threading.Thread(target=go, args=(job, 9620 + 100 * i)) for i, job in enumerate(jobs)]
    try:
        for t in threads:
            t.start()
        for t in threads:
            t.join()
    finally:
        srv.shutdown()
        shutil.rmtree(site, ignore_errors=True)
    print(f"{'FAIL' if failures else 'PASS'} verify-lists-live: {len(failures)} failure(s)", flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
