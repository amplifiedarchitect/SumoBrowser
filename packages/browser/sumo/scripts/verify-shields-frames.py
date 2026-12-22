#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-shields-frames.py — Shields on nested third-party frames, on elements added after
load, and on the first page after launch (the test build, headless).

Sites are IANA example names mapped to this PC (--host-resolver-rules: nothing leaves it):
top.example.com holds a frame from b.example.net, which holds two frames from c.example.org.
Test rules come in with --sumo-shields-extra-rules (the bundled lists stay as they are):
  1. cold start: the first page after launch is filtered (an ad host's image blocked)
  2. nested frames: $third-party and $domain= go by the frame that makes the request
     (b's own image loads, top's image from b is blocked; c's frame is blocked by b's
     $domain=; inside c, c's image loads and b's is blocked)
  3. dynamic element hiding: divs added 2 s after load are hidden by generic class and id
     rules; a site exception (#@#) keeps its div shown; the page's own content stays shown
Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import struct
import sys
import tempfile
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/shields-frames"
LOG = sumo_cdp.LOGS + "/verify-shields-frames.log"
RULES = sumo_cdp.LOGS + "/verify-shields-frames.rules.txt"
HOSTS = "MAP *.example.com 127.0.0.1,MAP *.example.net 127.0.0.1,MAP *.example.org 127.0.0.1"
RULE_TEXT = """! Sumo Shields test rules (verify-shields-frames.py)
||ads.example.org^
/sumo-nested/*$third-party,image
/frame-c.html$subdocument,domain=b.example.net
##.sumo-test-ad-banner
###sumo-test-ad-box
##.sumo-test-ad-excepted
top.example.com#@#.sumo-test-ad-excepted
"""
PROBE = """const report = (name, ok) => top.postMessage({sumo: name, ok}, '*');
const probe = (name, src) => { const i = new Image();
  i.onload = () => report(name, true); i.onerror = () => report(name, false); i.src = src; };"""
PAGES = {
    "top.html": """<!doctype html><title>Sumo frames test</title>
<script>
window.results = {};
addEventListener('message', e => { if (e.data && e.data.sumo) results[e.data.sumo] = e.data.ok; });
PROBE
probe('top:control', 'http://top.example.com:PORT/ok.png');
probe('top:ads', 'http://ads.example.org:PORT/cold.png');
setTimeout(() => {
  const add = (key, value) => { const d = document.createElement('div');
    d[key] = value; d.textContent = 'ad ' + value; document.body.appendChild(d); return d; };
  window.dyn = {banner: add('className', 'sumo-test-ad-banner'),
                box: add('id', 'sumo-test-ad-box'),
                excepted: add('className', 'sumo-test-ad-excepted'),
                content: add('className', 'sumo-test-content')};
}, 2000);
</script>
<p>Top page</p>
<iframe src="http://b.example.net:PORT/frame-b.html"></iframe>""",
    "frame-b.html": """<!doctype html><script>PROBE
probe('b:own', 'http://b.example.net:PORT/sumo-nested/own.png');
probe('b:top', 'http://top.example.com:PORT/sumo-nested/top.png');
</script>
<iframe src="http://c.example.org:PORT/frame-c.html"></iframe>
<iframe src="http://c.example.org:PORT/frame-c2.html"></iframe>""",
    "frame-c.html": """<!doctype html><script>top.postMessage({sumo: 'c:loaded', ok: true}, '*');
</script>""",
    "frame-c2.html": """<!doctype html><script>PROBE
probe('c2:own', 'http://c.example.org:PORT/sumo-nested/own.png');
probe('c2:b', 'http://b.example.net:PORT/sumo-nested/b.png');
</script>""",
}


def png_1x1():
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"\x00\x00\x00\x00\x00")) + chunk(b"IEND", b""))


DISPLAY_JS = """JSON.stringify(window.dyn ? Object.fromEntries(Object.entries(dyn).map(
  ([k, d]) => [k, getComputedStyle(d).display])) : null)"""

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def main():
    site_dir = tempfile.mkdtemp(prefix="shields-frames-")
    srv, http_port = sumo_cdp.serve(site_dir)
    for name, text in PAGES.items():
        with open(os.path.join(site_dir, name), "w") as f:
            f.write(text.replace("PROBE", PROBE).replace("PORT", str(http_port)))
    os.makedirs(os.path.join(site_dir, "sumo-nested"))
    for name in ("ok.png", "cold.png", "sumo-nested/own.png", "sumo-nested/top.png",
                 "sumo-nested/b.png"):
        with open(os.path.join(site_dir, name), "wb") as f:
            f.write(png_1x1())
    with open(RULES, "w") as f:
        f.write(RULE_TEXT)
    url = f"http://top.example.com:{http_port}/top.html"
    # The example names are plain http: no HTTPS upgrade (Settings default off here).
    sumo_cdp.fresh_profile(PROFILE, preferences={"sumo": {"shields": {"https_upgrade": False}}})
    port = sumo_cdp.free_port(9500)
    proc = None
    try:
        sumo_cdp.kill_test_chrome()
        proc = sumo_cdp.launch(PROFILE, port, first_run=False, log_file=LOG,
                               extra=[f"--host-resolver-rules={HOSTS}",
                                      f"--sumo-shields-extra-rules={sumo_cdp.win_path(RULES)}"])
        pg = sumo_cdp.page(port, timeout=60)  # no wait for the engine: the cold start
        sumo_cdp.navigate(pg, url, settle=8)
        results = sumo_cdp.evaluate(pg, "JSON.stringify(window.results || null)")
        results = json.loads(results or "null") or {}
        print("INFO results " + json.dumps(results), flush=True)
        check("1 cold start: the page loads", results.get("top:control") is True)
        check("1 cold start: the first page is filtered", results.get("top:ads") is False)
        check("2 b's own image loads (first party to b)", results.get("b:own") is True)
        check("2 top's image from b is blocked (third party to b)", results.get("b:top") is False)
        check("2 c's frame blocked by b's $domain= rule", "c:loaded" not in results)
        check("2 c's own image loads inside c", results.get("c2:own") is True)
        check("2 b's image from c is blocked", results.get("c2:b") is False)
        display = json.loads(sumo_cdp.evaluate(pg, DISPLAY_JS) or "null") or {}
        print("INFO display " + json.dumps(display), flush=True)
        check("3 ad div added after load hidden (class rule)", display.get("banner") == "none")
        check("3 ad div added after load hidden (id rule)", display.get("box") == "none")
        check("3 site exception keeps its div shown", display.get("excepted") == "block")
        check("3 the page's own content shown", display.get("content") == "block")
        pg.close()
    except Exception as e:  # report, don't hang
        check("run", False, repr(e))
    finally:
        if proc:
            sumo_cdp.close_browser(port, proc)
        srv.shutdown()
    print(f"\n{'FAIL' if failures else 'PASS'}: Shields frames, dynamic hiding, cold start "
          f"({len(failures)} failure(s))")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
