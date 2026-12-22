#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-tor.py — Sumo Tor windows, end to end on the test build (headless, muted).

  1. Tor.openWindow(check.torproject.org/api/ip): tor starts, connects (<= 150 s)
  2. the Tor window's page says IsTor: true, and its IP is not this machine's
     (a regular tab asks api.ipify.org for the real one)
  3. no DNS leak: the net log has no host resolution for any host the Tor window
     visited (Tor resolves them); tor.exe runs from <build>\\SumoTor
  4. WebRTC in the Tor window gathers no ICE candidate (no UDP outside the proxy)
  5. a .onion address loads in the Tor window (the Tor Project's onion site)
  6. a .onion address in a regular tab does not load (the tab offers a Tor window);
     no DNS query for it anywhere
  7. closing the Tor window stops tor
  8. per-site circuits: two sites in Tor windows never share a circuit (tor's control
     port shows each site's SOCKS username on its own circuits)
  9. "New Tor connection for this site": the site's circuits are replaced and its exit
     IP changes (up to 3 tries: a new circuit can pick the same exit by chance)
 10. an http .onion page is a secure context (window.isSecureContext)
 11. HTTPS-Only in Tor windows: an http-only site stops at Chromium's "Connection is not
     secure" dialog (on a blank page) instead of loading; .onion stays http (exempt)
 12. the Tor new tab page is Sumo's own: "New Tor tab", what Tor protects and what it does
     not, "Connected to Tor" live, "New Tor connection for this site"
 13. Onion-Location: www.torproject.org's header gives its .onion address in a regular tab
     (Tor.getOnionLocation, what the address bar's "Open in Tor" shows); opening it
     (Tor.openOnionLocation, the button's click) loads the .onion in a Tor window
 14. bridges (Settings > Advanced > Tor, seeded in Local State): a Tor window connects
     through the built-in obfs4 bridges, and through Snowflake; tor runs lyrebird from
     the build's SumoTor folder, with no console window. --no-bridges skips them.
Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import json
import os
import re
import socket
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/tor"
LOG = sumo_cdp.LOGS + "/verify-tor.log"
NETLOG = sumo_cdp.LOGS + "/verify-tor.netlog.json"
TOR_CHECK = "https://check.torproject.org/api/ip"
HTTP_ONLY = "http://httpforever.com/"  # refuses https: HTTPS-Only must stop and ask
# (httpforever.com fails the TLS handshake on purpose; neverssl.com serves valid https)
HTTP_ONLY_NAME = "httpforever"
ONION_LOCATION_SITE = "https://www.torproject.org/"
ONION = "http://2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion/"
REAL_IP = "https://api.ipify.org/?format=json"
WEBRTC = """new Promise(done => {
  const pc = new RTCPeerConnection({iceServers: [{urls: 'stun:stun.nextcloud.com:443'}]});
  const found = [];
  pc.onicecandidate = e => { if (e.candidate && e.candidate.candidate) found.push(e.candidate.candidate); };
  pc.createDataChannel('x');
  pc.createOffer().then(o => pc.setLocalDescription(o));
  setTimeout(() => { pc.close(); done(found); }, 6000);
})"""

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def tor_processes(name="tor"):
    """tor.exe (or lyrebird.exe) paths started from the test build's folder. An installed Sumo (the user's daily one, the
    agents') runs its own tor.exe from its own folder; those are not the test's and are left out."""
    ps = (f"Get-Process {name} -ErrorAction SilentlyContinue | "
          "ForEach-Object { $_.Path }")
    out = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", ps],
                         capture_output=True, text=True, timeout=60).stdout
    build = sumo_cdp.RUN_DIR_WIN.rstrip("\\").lower() + "\\"
    return [line.strip() for line in out.splitlines() if line.strip().lower().startswith(build)]


def target_page(port, target_id, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        for t in sumo_cdp.targets(port):
            if t.get("id") == target_id and t.get("webSocketDebuggerUrl"):
                return sumo_cdp.Cdp(t["webSocketDebuggerUrl"], timeout=60)
        time.sleep(1)
    raise RuntimeError(f"no target {target_id}")


def body_text(pg):
    return sumo_cdp.evaluate(pg, "document.body ? document.body.innerText : ''") or ""


def site_circuits():
    """{site: {circuit ids}} from tor's control port (cookie auth)."""
    port = int(re.findall(r"sumo_tor: control on 127\.0\.0\.1:(\d+)", open(LOG, errors="replace").read())[-1])
    cookie = open(PROFILE + "/Sumo Tor/control_auth_cookie", "rb").read().hex().upper()
    with socket.create_connection(("127.0.0.1", port), timeout=15) as s:
        f = s.makefile("rwb")
        f.write(f"AUTHENTICATE {cookie}\r\nGETINFO circuit-status\r\nQUIT\r\n".encode()); f.flush()
        text = f.read().decode(errors="replace")
    circuits = {}
    for line in text.splitlines():
        m = re.search(r'SOCKS_USERNAME="([^"]+)"', line)
        if m:
            circuits.setdefault(m.group(1), set()).add(line.split(" ")[0])
    return circuits


def exit_ip(pg, url=TOR_CHECK):
    sumo_cdp.navigate(pg, url, settle=10)
    try:
        return json.loads(body_text(pg)).get("IP")
    except ValueError:
        return None


def main():
    sumo_cdp.fresh_profile(PROFILE)
    # --seed-tor-cache DIR: start from a cached relay list (a profile's second Tor
    # window), e.g. when the network is too busy for a cold start in 150 s.
    if "--seed-tor-cache" not in sys.argv and os.environ.get("SUMO_TOR_SEED_CACHE"):
        sys.argv += ["--seed-tor-cache", os.environ["SUMO_TOR_SEED_CACHE"]]
    if "--seed-tor-cache" in sys.argv:
        import shutil
        src = sys.argv[sys.argv.index("--seed-tor-cache") + 1]
        shutil.copytree(src, PROFILE + "/Sumo Tor/data",
                        ignore=shutil.ignore_patterns("lock"))
    port = sumo_cdp.free_port(9470)
    proc = None
    try:
        sumo_cdp.kill_test_chrome()
        proc = sumo_cdp.launch(
            PROFILE, port, first_run=False, log_file=LOG,
            extra=[f"--log-net-log={sumo_cdp.win_path(NETLOG)}",
                   "--net-log-capture-mode=Default"])
        b = sumo_cdp.browser(port)
        time.sleep(3)
        # The regular tab, taken before the Tor window exists.
        regular = next(x for x in sumo_cdp.targets(port) if x.get("type") == "page")

        start = time.time()
        r = b.call("Tor.openWindow", {"url": TOR_CHECK}, timeout=60)
        target = r["targetId"]
        state = r["status"]
        while state["state"] not in ("ready", "failed") and time.time() - start < 150:
            time.sleep(2)
            state = b.call("Tor.getStatus")["status"]
        check("1 Tor connected", state["state"] == "ready",
              f"{json.dumps(state)} after {time.time() - start:.0f}s")

        tor_page = target_page(port, target)
        tor_page.call("Page.enable")
        tor_page.call("Page.reload")  # the first load waited for circuits
        time.sleep(12)
        text = body_text(tor_page)
        try:
            tor_ip = json.loads(text)
        except ValueError:
            tor_ip = {}
        check("2 check.torproject.org says IsTor", tor_ip.get("IsTor") is True, text[:200])

        real = sumo_cdp.Cdp(regular["webSocketDebuggerUrl"], timeout=60)
        sumo_cdp.navigate(real, REAL_IP, settle=6)
        try:
            real_ip = json.loads(body_text(real)).get("ip")
        except ValueError:
            real_ip = None
        check("2 Tor IP differs from this machine's", bool(real_ip) and tor_ip.get("IP") != real_ip,
              f"tor={tor_ip.get('IP')} real={real_ip}")

        paths = tor_processes()
        check("3 tor.exe from the build's SumoTor folder",
              any(p.lower().endswith("\\sumotor\\tor.exe") for p in paths), "; ".join(paths))

        candidates = sumo_cdp.evaluate(tor_page, WEBRTC, timeout=30) or []
        check("4 WebRTC gathers nothing in the Tor window", candidates == [], json.dumps(candidates)[:200])

        sumo_cdp.navigate(tor_page, ONION, settle=25)
        title = sumo_cdp.evaluate(tor_page, "document.title") or ""
        check("5 .onion loads in the Tor window", "tor" in title.lower(), title)
        onion_state = sumo_cdp.evaluate(
            tor_page, "JSON.stringify({p: location.protocol, s: window.isSecureContext})") or "{}"
        onion_state = json.loads(onion_state)
        check("10 an http .onion page is a secure context", onion_state.get("s") is True, json.dumps(onion_state))
        check("11 .onion stays http (exempt from HTTPS-Only)", onion_state.get("p") == "http:",
              json.dumps(onion_state))

        # Chromium 160 asks in a dialog (kHttpsFirstDialogUi, on by default), not a full-page warning: the
        # throttle cancels the HTTP fallback with ERR_BLOCKED_BY_CLIENT and an empty error page
        # ("<html></html>", committed as chrome-error://), and the "Connection is not secure" dialog sits on
        # it. A site that loaded, or a load still under way, is neither; any other error page has text.
        sumo_cdp.navigate(tor_page, HTTP_ONLY, settle=20)
        page = json.loads(sumo_cdp.evaluate(tor_page, """JSON.stringify({u: location.href, t: document.title,
            r: document.readyState, body: document.body ? document.body.innerText : '',
            html: document.documentElement.outerHTML})""") or "{}")
        hist = tor_page.call("Page.getNavigationHistory")
        entry = hist["entries"][hist["currentIndex"]]["url"] if hist.get("entries") else ""
        check("11 HTTPS-Only in the Tor window: an http-only site stops at the dialog (the page does not load)",
              entry == HTTP_ONLY and page.get("u", "").startswith("chrome-error://")
              and page.get("r") == "complete" and page.get("body") == "" and HTTP_ONLY_NAME not in page.get("html", ""),
              json.dumps({"entry": entry, **{k: page.get(k) for k in ("u", "t", "r", "body")}}))

        sumo_cdp.navigate(tor_page, "chrome://newtab/", settle=4)
        ntp = sumo_cdp.evaluate(tor_page, """JSON.stringify({
            title: document.title, state: (document.getElementById('state') || {}).textContent || '',
            text: document.body ? document.body.innerText : ''})""") or "{}"
        ntp = json.loads(ntp)
        want = ["Tor protects", "Tor does not protect", "New Tor connection for this site"]
        check("12 the Tor new tab page is Sumo's own",
              ntp.get("title") == "New Tor tab" and all(w in ntp.get("text", "") for w in want),
              f"title={ntp.get('title')!r} missing={[w for w in want if w not in ntp.get('text', '')]}")
        check("12 the Tor new tab page shows the live state", ntp.get("state") == "Connected to Tor",
              repr(ntp.get("state")))

        sumo_cdp.navigate(real, ONION, settle=6)
        url_now = sumo_cdp.evaluate(real, "location.href") or ""
        check("6 .onion in a regular tab does not load there (the tab stays put)",
              ".onion" not in url_now and url_now.startswith("https://api.ipify.org"), url_now)

        # 13. Onion-Location, in the regular tab.
        sumo_cdp.navigate(real, ONION_LOCATION_SITE, settle=8)
        named = b.call("Tor.getOnionLocation", {"targetId": regular["id"]}).get("onionUrl", "")
        check("13 Onion-Location header gives the site's .onion", named.startswith("http") and ".onion" in named,
              named or "none")
        onion_tab = None
        try:
            onion_tab = b.call("Tor.openOnionLocation", {"targetId": regular["id"]}, timeout=60)["targetId"]
            opg = target_page(port, onion_tab)
            time.sleep(25)
            loaded = json.loads(sumo_cdp.evaluate(
                opg, "JSON.stringify({u: location.href, t: document.title})") or "{}")
            check("13 Open in Tor loads the .onion in a Tor window",
                  ".onion" in loaded.get("u", "") and "tor" in loaded.get("t", "").lower(), json.dumps(loaded))
        except Exception as e:
            check("13 Open in Tor loads the .onion in a Tor window", False, repr(e))
        if onion_tab:
            b.call("Target.closeTarget", {"targetId": onion_tab})

        # 8. Per-site circuits: a second site in the Tor window.
        other = b.call("Tor.openWindow", {"url": "https://api.ipify.org/?format=json"},
                       timeout=60)["targetId"]
        time.sleep(12)
        exit_ip(tor_page)
        circuits = site_circuits()
        a, c = circuits.get("torproject.org", set()), circuits.get("ipify.org", set())
        check("8 each site has its own circuits", bool(a) and bool(c) and not (a & c),
              json.dumps({k: sorted(v) for k, v in circuits.items()}))

        # 9. New Tor connection for this site.
        before_ip, before_circuits, changed = exit_ip(tor_page), circuits.get("torproject.org", set()), False
        for attempt in range(3):
            b.call("Tor.newCircuitForSite", {"targetId": target}, timeout=60)
            time.sleep(12)
            after_ip = exit_ip(tor_page)
            after_circuits = site_circuits().get("torproject.org", set())
            if after_ip and after_ip != before_ip and not (after_circuits & before_circuits):
                changed = True
                break
        check("9 New Tor connection for this site: new circuit and exit", changed,
              f"{before_ip} -> {after_ip} after {attempt + 1} tr{'y' if attempt == 0 else 'ies'}")
        b.call("Target.closeTarget", {"targetId": other})
        time.sleep(2)

        b.call("Target.closeTarget", {"targetId": target})
        time.sleep(10)
        left = tor_processes()
        check("7 closing the Tor window stops tor", not left, "; ".join(left))
    except Exception as e:
        check("run", False, repr(e))
    finally:
        if proc:
            sumo_cdp.close_browser(port, proc)

    # 3 (DNS): no DNS query for what the Tor window visited, nor the onion. Real
    # queries show as HOST_RESOLVER_MANAGER_JOB / DNS_TRANSACTION; a plain
    # HOST_RESOLVER_MANAGER_REQUEST can be a local-only lookup (cache, hosts file).
    try:
        with open(NETLOG, encoding="utf-8", errors="replace") as f:
            log = f.read()
        resolver_hosts = set()
        data = json.loads(log if log.rstrip().endswith("}") else log.rstrip().rstrip(",") + "]}")
        types = {v: k for k, v in data["constants"]["logEventTypes"].items()}
        for ev in data.get("events", []):
            name = types.get(ev.get("type"), "")
            params = ev.get("params") or {}
            host = params.get("host") or params.get("hostname") or ""
            if name in ("HOST_RESOLVER_MANAGER_JOB", "DNS_TRANSACTION") and host:
                resolver_hosts.add(host)
        # The regular tab opens the Onion-Location site on purpose (13): its own lookup is no leak. The Tor
        # window never opens that host (Open in Tor goes to the .onion).
        regular_host = ONION_LOCATION_SITE.split("/")[2]
        leaked = sorted(h for h in resolver_hosts if ("torproject.org" in h or ".onion" in h)
                        and h.split("://")[-1].split(":")[0].rstrip("/") != regular_host)
        check("3 no DNS lookup for Tor window or .onion hosts", not leaked, ", ".join(leaked))
    except Exception as e:
        check("3 net log readable", False, repr(e))
    if "--no-bridges" not in sys.argv:
        for mode in ("obfs4", "snowflake"):
            bridge_case(mode)
    print(f"\n{'FAIL' if failures else 'PASS'}: Tor windows ({len(failures)} failure(s))")


def bridge_case(mode):
    """14. A fresh profile whose Local State says bridges = mode: a Tor window connects through them."""
    profile = PROFILE + "-" + mode
    sumo_cdp.fresh_profile(profile, local_state={"sumo": {"tor": {"bridges": mode}}})
    port = sumo_cdp.free_port(9480)
    proc = None
    try:
        sumo_cdp.kill_test_chrome()
        # --vmodule: every line tor prints goes to the log (Bootstrapped N%, each bridge), so a stall shows where.
        proc = sumo_cdp.launch(profile, port, first_run=False, log_file=LOG + "." + mode,
                               extra=["--vmodule=sumo_tor_launcher=1"])
        b = sumo_cdp.browser(port)
        time.sleep(3)
        start = time.time()
        r = b.call("Tor.openWindow", {"url": TOR_CHECK}, timeout=60)
        state = r["status"]
        while state["state"] not in ("ready", "failed") and time.time() - start < 240:
            time.sleep(3)
            state = b.call("Tor.getStatus")["status"]
        lyrebird = tor_processes("lyrebird")
        check(f"14 bridges {mode}: lyrebird runs from the build's SumoTor folder",
              any(p.lower().endswith("\\sumotor\\lyrebird.exe") for p in lyrebird), "; ".join(lyrebird))
        check(f"14 bridges {mode}: Tor connected", state["state"] == "ready",
              f"{json.dumps(state)} after {time.time() - start:.0f}s")
        if state["state"] == "ready":
            pg = target_page(port, r["targetId"])
            # Navigate, never reload: the window loads TOR_CHECK itself once Tor is ready, and a reload sent
            # before that load commits reloads the new tab page instead.
            sumo_cdp.navigate(pg, TOR_CHECK, settle=20)
            try:
                ok = json.loads(body_text(pg)).get("IsTor") is True
            except ValueError:
                ok = False
            check(f"14 bridges {mode}: check.torproject.org says IsTor", ok, body_text(pg)[:200])
        else:
            steps = re.findall(r"Bootstrapped \d+%[^\r\n]*", open(LOG + "." + mode, errors="replace").read())
            print(f"INFO 14 bridges {mode}: tor's last step: {steps[-1] if steps else 'none'}", flush=True)
    except Exception as e:
        check(f"14 bridges {mode}", False, repr(e))
    finally:
        if proc:
            sumo_cdp.close_browser(port, proc)


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
