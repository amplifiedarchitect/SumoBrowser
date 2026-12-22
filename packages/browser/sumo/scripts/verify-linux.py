#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-linux.py — the checks of a Linux build (out/<dir>/sumo) that need it running;
smoke-linux.sh runs it. Headless and muted, its own profile, and the login entry goes to a
test folder (--sumo-link-test-run-key=<folder>), never ~/.config/autostart. It stops only
what it started: the browser's process group and the sumo-link of its own profile.

  1. the agent extension loads and sumo-link is off by default (no sumo-link of this
     profile, no autostart file)
  2. the switch turns it on: sumo-link runs from <out>/SumoLink with its data in the
     profile, and the test folder holds one entry, sumo-<profile hash>.desktop, that starts
     Sumo itself in the tray on this profile
  3. the switch turns it off: sumo-link ends and the autostart file is gone
  4. Tor.openWindow(check.torproject.org/api/ip): tor runs from <out>/SumoTor and the page
     says IsTor: true
  5. closing the browser ends tor; nothing of this profile is left running
--appimage: the browser runs as from an AppImage (APPIMAGE and APPDIR set), so the entry must
start the AppImage file, never the program in its mount, which is gone after the run.
Usage: verify-linux.py <dir with sumo> [--appimage]   (PASS/FAIL lines, then "N failure(s)")
"""
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/linux"
AUTOSTART = sumo_cdp.SUMO + "/build/test-profiles/linux-autostart"
LOG = sumo_cdp.LOGS + "/verify-linux.log"
TOR_CHECK = "https://check.torproject.org/api/ip"

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)
    return ok


def agent_extension_id():
    return sumo_cdp.agent_extension_id()  # the ID the build used (gn sumo_agent_extension_id)


def free_port(preferred, span=60):
    for p in range(preferred, preferred + span):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                pass
    return preferred


def procs(exe):
    """[(pid, argv)] of processes running `exe` whose command line names this test profile."""
    found = []
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            if os.readlink(f"/proc/{pid}/exe") != exe:
                continue
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                argv = [a.decode(errors="replace") for a in f.read().split(b"\0") if a]
        except OSError:
            continue
        if any(PROFILE in a for a in argv):
            found.append((int(pid), argv))
    return found


def wait_for(fn, timeout, step=1.0):
    end = time.time() + timeout
    value = fn()
    while not value and time.time() < end:
        time.sleep(step)
        value = fn()
    return value


def set_link(pg, on):
    return sumo_cdp.evaluate(pg, "new Promise(r => chrome.sumo.setPref('sumo.link.enabled', "
                                 f"{'true' if on else 'false'}, ok => r(ok)))")


def main():
    out = os.path.abspath(sys.argv[1])
    appimage = "--appimage" in sys.argv[2:]
    chrome = out + "/sumo"  # build-linux.sh links it to chrome
    link_exe = out + "/SumoLink/sumo-link"
    tor_exe = out + "/SumoTor/tor"
    image = out + "/Sumo-test.AppImage"
    sumo_cdp.fresh_profile(PROFILE)
    shutil.rmtree(AUTOSTART, ignore_errors=True)
    os.makedirs(AUTOSTART)
    # The assistant's data in a scratch folder, never the user's own ~/.sumo (a caller's SUMO_DIR is kept).
    data = tempfile.mkdtemp(prefix="sumo-verify-linux-")
    os.environ.setdefault("SUMO_DIR", data)
    port = free_port(9620)
    ext = agent_extension_id()
    proc = subprocess.Popen(
        [chrome, "--headless=new", "--mute-audio", "--autoplay-policy=user-gesture-required",
         "--disable-gpu", "--no-first-run", "--no-default-browser-check",
         f"--remote-debugging-port={port}", "--remote-allow-origins=*",
         f"--user-data-dir={PROFILE}", "--window-size=1280,900", "--enable-logging",
         f"--log-file={LOG}", f"--sumo-link-test-run-key={AUTOSTART}", "about:blank"],
        cwd=out, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=True,
        env=dict(os.environ, APPIMAGE=image, APPDIR=out) if appimage else None)
    try:
        b = sumo_cdp.browser(port)
        time.sleep(6)
        pg = sumo_cdp.page(port)
        sumo_cdp.navigate(pg, f"chrome-extension://{ext}/app.html#/settings/advanced", settle=6)
        has_api = sumo_cdp.evaluate(pg, "!!(window.chrome && chrome.sumo && chrome.sumo.setPref)")
        check("1 the agent extension loads with chrome.sumo", has_api is True)
        check("1 sumo-link off by default", not procs(link_exe) and not os.listdir(AUTOSTART),
              f"running={len(procs(link_exe))} autostart={os.listdir(AUTOSTART)}")

        set_link(pg, True)
        running = wait_for(lambda: procs(link_exe), 20)
        check("2 the switch starts sumo-link from the build, data in the profile",
              len(running) == 1 and PROFILE + "/Sumo Link" in running[0][1],
              " ".join(running[0][1])[:300] if running else "not running")
        entries = wait_for(lambda: os.listdir(AUTOSTART), 10)
        text = open(f"{AUTOSTART}/{entries[0]}").read() if entries else ""
        exec_line = next((ln for ln in text.splitlines() if ln.startswith("Exec=")), "")
        program = image if appimage else os.path.realpath(chrome)
        check("2 the sign-in entry starts Sumo in the tray, on this profile"
              + (", by its AppImage file" if appimage else ""),
              len(entries) == 1 and re.fullmatch(r"sumo-\d+\.desktop", entries[0]) is not None
              and text.startswith("[Desktop Entry]") and exec_line.startswith(f'Exec="{program}" ')
              and '"--no-startup-window"' in exec_line and '"--sumo-start-in-tray"' in exec_line
              and f'"--user-data-dir={PROFILE}"' in exec_line,
              f"{entries} {exec_line[:300]}")

        set_link(pg, False)
        gone = wait_for(lambda: not procs(link_exe) and not os.listdir(AUTOSTART), 20)
        check("3 the switch stops sumo-link and removes the sign-in entry", gone,
              f"running={len(procs(link_exe))} autostart={os.listdir(AUTOSTART)}")

        start = time.time()
        r = b.call("Tor.openWindow", {"url": TOR_CHECK}, timeout=60)
        target, state = r["targetId"], r["status"]
        while state["state"] not in ("ready", "failed") and time.time() - start < 150:
            time.sleep(2)
            state = b.call("Tor.getStatus")["status"]
        check("4 Tor connected", state["state"] == "ready",
              f"{json.dumps(state)} after {time.time() - start:.0f}s")
        check("4 tor runs from the build's SumoTor folder", bool(procs(tor_exe)),
              f"{len(procs(tor_exe))} tor of this profile")
        t = next((x for x in sumo_cdp.targets(port) if x.get("id") == target), None)
        tor_ip = {}
        if t and t.get("webSocketDebuggerUrl"):
            tp = sumo_cdp.Cdp(t["webSocketDebuggerUrl"], timeout=60)
            tp.call("Page.enable")
            tp.call("Page.reload")  # the first load waited for circuits
            time.sleep(12)
            body = sumo_cdp.evaluate(tp, "document.body ? document.body.innerText : ''") or ""
            try:
                tor_ip = json.loads(body)
            except ValueError:
                tor_ip = {"body": body[:200]}
            tp.close()
        check("4 check.torproject.org says IsTor", tor_ip.get("IsTor") is True, json.dumps(tor_ip)[:200])

        try:
            b.ws.send('{"id": 99, "method": "Browser.close"}')
            b.close()
        except Exception:
            pass
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            pass
        left = wait_for(lambda: not (procs(tor_exe) or procs(chrome)), 20)
        check("5 closing the browser ends tor and the browser", left,
              f"tor={len(procs(tor_exe))} chrome={len(procs(chrome))}")
    except Exception as e:  # noqa: BLE001 — any harness error is a failure with its reason
        check("harness", False, f"{type(e).__name__}: {e}")
    finally:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except OSError:
            pass
        for pid, _ in procs(link_exe) + procs(tor_exe) + procs(chrome):
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass
        shutil.rmtree(AUTOSTART, ignore_errors=True)
        shutil.rmtree(data, ignore_errors=True)
    print(f"{len(failures)} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
