#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-fingerprinting.py — Shields fingerprinting protection on the test build (headless).

The same canvas, WebGL, audio and navigator read on two local sites (127.0.0.1 and
localhost), in two sessions of one profile, with the site's switch off and on
(Shields.setSiteProtection, what the panel and the agent tools use):
  1. one session, one site: the same values every time (reload)
  2. two sites: the canvas hash differs
  3. fingerprinting off on both sites: the real values, the same on both; on again:
     the first session's values come back
  4. a new session (restart): the site's canvas hash differs from the first session's
  5. an Incognito-type context (Target.createBrowserContext) farbles too
  6. a Tor window farbles too (https://example.com over Tor; tor connects <= 150 s)
Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/fingerprinting"
LOG = sumo_cdp.LOGS + "/verify-fingerprinting.log"
EXTRA = ["--enable-unsafe-swiftshader"]  # WebGL in a headless test build
TOR_PAGE = "https://example.com/"

# Reads what a fingerprinting script reads; hashes are the first 8 bytes of SHA-256.
FP_JS = r"""(async () => {
  const hex = async d => [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))]
      .slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
  const enc = s => new TextEncoder().encode(s);
  const c = document.createElement('canvas'); c.width = 220; c.height = 60;
  const x = c.getContext('2d');
  x.fillStyle = '#f60'; x.fillRect(10, 10, 100, 30);
  x.fillStyle = '#069'; x.font = '16px Arial'; x.fillText('Sumo fingerprint check', 4, 40);
  x.strokeStyle = 'rgba(102,204,0,0.7)'; x.beginPath(); x.arc(170, 30, 20, 0, 7); x.stroke();
  const out = {canvas: await hex(enc(c.toDataURL())),
               pixels: await hex(x.getImageData(0, 0, 220, 60).data),
               hc: navigator.hardwareConcurrency, dm: navigator.deviceMemory,
               langs: navigator.languages.join(','), sw: screen.width, sh: screen.height,
               webgl: null, renderer: null, audio: null};
  try {
    const g = document.createElement('canvas'); g.width = 64; g.height = 64;
    const gl = g.getContext('webgl', {preserveDrawingBuffer: true});
    if (gl) {
      gl.clearColor(0.2, 0.4, 0.6, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      out.webgl = await hex(enc(g.toDataURL()));
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      out.renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
    }
  } catch (e) {}
  try {
    const ac = new OfflineAudioContext(1, 44100, 44100);
    const o = ac.createOscillator(); o.type = 'triangle'; o.frequency.value = 10000;
    const k = ac.createDynamicsCompressor(); o.connect(k); k.connect(ac.destination); o.start(0);
    const d = (await ac.startRendering()).getChannelData(0);
    let s = 0; for (let i = 4500; i < 5000; i++) s += Math.abs(d[i]);
    out.audio = s.toString();
  } catch (e) {}
  return JSON.stringify(out);
})()"""

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def read_fp(pg, url):
    sumo_cdp.navigate(pg, url, settle=3)
    return json.loads(sumo_cdp.evaluate(pg, FP_JS, timeout=60) or "{}")


def same(a, b):
    """Same values (WebGL only where both have it)."""
    keys = ["canvas", "pixels", "audio", "hc", "dm", "langs", "sw", "sh"]
    if a.get("webgl") and b.get("webgl"):
        keys.append("webgl")
    return all(a.get(k) == b.get(k) for k in keys)


def protection(b, url, on):
    b.call("Shields.setSiteProtection",
           {"url": url, "protection": "fingerprinting", "enabled": on})


def target_page(port, target_id, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        for t in sumo_cdp.targets(port):
            if t.get("id") == target_id and t.get("webSocketDebuggerUrl"):
                return sumo_cdp.Cdp(t["webSocketDebuggerUrl"], timeout=90)
        time.sleep(1)
    raise RuntimeError(f"no target {target_id}")


def main():
    site_dir = tempfile.mkdtemp(prefix="fingerprinting-")
    with open(os.path.join(site_dir, "fp.html"), "w") as f:
        f.write("<!doctype html><title>Sumo fingerprinting test</title><p>fp</p>")
    srv, http_port = sumo_cdp.serve(site_dir)
    site_a = f"http://127.0.0.1:{http_port}/fp.html"
    site_b = f"http://localhost:{http_port}/fp.html"
    sumo_cdp.fresh_profile(PROFILE)
    port = sumo_cdp.free_port(9480)
    proc = None
    try:
        sumo_cdp.kill_test_chrome()
        proc = sumo_cdp.launch(PROFILE, port, extra=EXTRA, first_run=False, log_file=LOG)
        b = sumo_cdp.browser(port)
        time.sleep(5)
        pg = sumo_cdp.page(port)
        a1 = read_fp(pg, site_a)
        a1b = read_fp(pg, site_a)
        b1 = read_fp(pg, site_b)
        print("INFO site A " + json.dumps(a1), flush=True)
        print("INFO site B " + json.dumps(b1), flush=True)
        check("1 same site, same session: same values", a1.get("canvas") and same(a1, a1b))
        check("2 two sites: canvas differs", a1.get("canvas") != b1.get("canvas"))
        check("2 two sites: audio differs", a1.get("audio") != b1.get("audio"))
        if a1.get("webgl") and b1.get("webgl"):
            check("2 two sites: WebGL differs", a1["webgl"] != b1["webgl"])
            check("2 WebGL renderer masked", a1.get("renderer") == "WebKit WebGL",
                  str(a1.get("renderer")))
        else:
            print("INFO no WebGL context in this headless run (canvas covers the check)")

        protection(b, site_a, False)
        protection(b, site_b, False)
        a_off = read_fp(pg, site_a)
        b_off = read_fp(pg, site_b)
        print("INFO off " + json.dumps(a_off), flush=True)
        check("3 off: the same real values on both sites", same(a_off, b_off))
        check("3 off: canvas differs from the farbled one", a_off.get("canvas") != a1.get("canvas"))
        protection(b, site_a, True)
        protection(b, site_b, True)
        check("3 on again: the session's values come back",
              same(read_fp(pg, site_a), a1) and same(read_fp(pg, site_b), b1))

        ctx = b.call("Target.createBrowserContext")["browserContextId"]
        tid = b.call("Target.createTarget", {"url": "about:blank",
                                             "browserContextId": ctx})["targetId"]
        inc = target_page(port, tid)
        i1 = read_fp(inc, site_a)
        check("5 Incognito-type context farbles", i1.get("canvas") not in (None, a_off.get("canvas"))
              and i1.get("audio") != a_off.get("audio"), json.dumps(i1))
        inc.close()
        b.call("Target.disposeBrowserContext", {"browserContextId": ctx})

        start = time.time()
        r = b.call("Tor.openWindow", {"url": TOR_PAGE}, timeout=60)
        state = r["status"]
        while state["state"] not in ("ready", "failed") and time.time() - start < 150:
            time.sleep(2)
            state = b.call("Tor.getStatus")["status"]
        check("6 Tor connected", state["state"] == "ready",
              f"{json.dumps(state)} after {time.time() - start:.0f}s")
        if state["state"] == "ready":
            tor = target_page(port, r["targetId"])
            t1 = read_fp(tor, TOR_PAGE)
            if not t1.get("canvas"):  # the first load may have waited for circuits
                time.sleep(10)
                t1 = read_fp(tor, TOR_PAGE)
            check("6 Tor window farbles", t1.get("canvas") not in (None, a_off.get("canvas"))
                  and t1.get("audio") != a_off.get("audio"), json.dumps(t1))
            tor.close()
        pg.close()

        sumo_cdp.close_browser(port, proc)
        port = sumo_cdp.free_port(port + 1)
        proc = sumo_cdp.launch(PROFILE, port, extra=EXTRA, first_run=False, log_file=LOG)
        sumo_cdp.browser(port)
        time.sleep(5)
        pg = sumo_cdp.page(port)
        a2 = read_fp(pg, site_a)
        check("4 new session: canvas differs", a2.get("canvas") not in (None, a1.get("canvas"),
                                                                       a_off.get("canvas")),
              json.dumps(a2))
        pg.close()
    except Exception as e:  # report, don't hang
        check("run", False, repr(e))
    finally:
        if proc:
            sumo_cdp.close_browser(port, proc)
        srv.shutdown()
    print(f"\n{'FAIL' if failures else 'PASS'}: fingerprinting protection ({len(failures)} failure(s))")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
