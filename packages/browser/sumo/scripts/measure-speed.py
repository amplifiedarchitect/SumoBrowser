#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""measure-speed.py — the hot paths of the test build as numbers, to compare two builds.

  start    launch to the browser answering (its debugging port), median of RUNS launches
  server   launch to the assistant's server answering its extension (/health with the launch key)
  page     a local page with REQUESTS small files and 3,000 classed elements, loaded LOADS times
           with Shields on and the cache off: navigation start to the load event, median

Headless, on a test profile of its own. It ends only the browsers it started. Prints one line per
number in milliseconds; exits 1 when a number could not be taken.

  python3 measure-speed.py [out dir name]
"""
import json
import os
import statistics
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/speed"
RUNS, LOADS, REQUESTS = 5, 12, 300
HEALTH = ("(async () => { const g = n => new Promise(r => chrome.sumo.getPref(n, x => r(x && x.value))); "
          "const port = await g('sumo.server.server_port'), key = await g('sumo.server.launch_key'); "
          "try { return (await fetch('http://127.0.0.1:' + port + '/health', "
          f"{{headers: {{'{sumo_cdp.LAUNCH_KEY_HEADER}': key}}}})).status }} catch (e) {{ return 0 }} }})()")


def assistant_answers(port):
    """The agent server answers the extension's own service worker (the key never leaves the browser)."""
    for t in sumo_cdp.targets(port) or []:
        if (t.get("type") == "service_worker" and t.get("webSocketDebuggerUrl")
                and t.get("url", "").startswith(f"chrome-extension://{sumo_cdp.AGENT_EXTENSION_ID}/")):
            sw = sumo_cdp.Cdp(t["webSocketDebuggerUrl"])
            try:
                return sumo_cdp.evaluate(sw, HEALTH, timeout=10) == 200
            finally:
                sw.close()
    return False


def close(port, proc):
    try:
        b = sumo_cdp.browser(port)
        b.ws.send(json.dumps({"id": 1, "method": "Browser.close"}))
        b.close()
    except Exception:
        pass
    try:
        proc.wait(timeout=30)
    except Exception:
        proc.kill()
    time.sleep(2)


def wait_until(fn, timeout, step=0.05):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if fn():
                return True
        except Exception:
            pass
        time.sleep(step)
    return False


def one_start(out):
    """(ms to the debugging port, ms to the assistant's server answering its extension), from a first-run profile."""
    sumo_cdp.fresh_profile(PROFILE)
    port = sumo_cdp.free_port(9700)
    t0 = time.time()
    proc = sumo_cdp.launch(PROFILE, port, first_run=False, out=out)
    try:
        if not wait_until(lambda: sumo_cdp.targets(port) is not None, 90):
            return None, None
        started = (time.time() - t0) * 1000
        ok = wait_until(lambda: assistant_answers(port), 30, step=0.25)
        return started, (time.time() - t0) * 1000 if ok else None
    finally:
        close(port, proc)


def make_page(directory):
    gif = bytes.fromhex("47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b")
    parts = ["<!doctype html><meta charset=utf-8><title>speed</title>"]
    for i in range(REQUESTS):
        kind = i % 3
        if kind == 0:
            name = f"img/banner-{i}.gif"
            parts.append(f'<img src="{name}" width=1 height=1>')
            data = gif
        elif kind == 1:
            name = f"js/widget-{i}.js"
            parts.append(f'<script src="{name}"></script>')
            data = f"window.n{i} = {i};".encode()
        else:
            name = f"css/part-{i}.css"
            parts.append(f'<link rel=stylesheet href="{name}">')
            data = f".c{i} {{ color: #{i % 999:03d} }}".encode()
        path = os.path.join(directory, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
    parts += [f'<div class="card c{i} item-{i % 40}" id="row-{i}">row {i}</div>' for i in range(3000)]
    with open(os.path.join(directory, "index.html"), "w") as f:
        f.write("\n".join(parts))


def page_loads(out):
    with tempfile.TemporaryDirectory() as site:
        make_page(site)
        srv, web = sumo_cdp.serve(site)
        sumo_cdp.fresh_profile(PROFILE)
        port = sumo_cdp.free_port(9700)
        proc = sumo_cdp.launch(PROFILE, port, first_run=False, out=out)
        try:
            sumo_cdp.wait_cdp(port)
            time.sleep(15)  # the filter lists finish loading
            pg = sumo_cdp.page(port, timeout=60)
            pg.call("Page.enable")
            pg.call("Network.enable")
            pg.call("Network.setCacheDisabled", {"cacheDisabled": True})
            times = []
            for i in range(LOADS):
                pg.call("Page.navigate", {"url": f"http://127.0.0.1:{web}/index.html?run={i}"})
                done = "(() => { const t = performance.timing; return t.loadEventEnd > 0 ? t.loadEventEnd - t.navigationStart : 0 })()"
                if not wait_until(lambda: (sumo_cdp.evaluate(pg, done, timeout=10) or 0) > 0, 60, step=0.1):
                    return None
                times.append(sumo_cdp.evaluate(pg, done))
            pg.close()
            return times[2:]  # the first loads warm the engine and the server's threads
        finally:
            close(port, proc)
            srv.shutdown()


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else None
    starts = [one_start(out) for _ in range(RUNS)]
    browser = [s for s, _ in starts if s]
    server = [p for _, p in starts if p]
    loads = page_loads(out)
    ok = len(browser) == RUNS and len(server) >= 3 and loads
    print(f"start  {statistics.median(browser):7.0f} ms  (launch to the browser answering; {RUNS} launches: "
          f"{' '.join(f'{x:.0f}' for x in browser)})" if browser else "start  not taken")
    print(f"server {statistics.median(server):7.0f} ms  (launch to the assistant's server answering: "
          f"{' '.join(f'{x:.0f}' for x in server)})" if server else "server not taken")
    print(f"page   {statistics.median(loads):7.0f} ms  ({REQUESTS} requests, Shields on, {len(loads)} loads: "
          f"{' '.join(str(int(x)) for x in loads)})" if loads else "page   not taken")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
