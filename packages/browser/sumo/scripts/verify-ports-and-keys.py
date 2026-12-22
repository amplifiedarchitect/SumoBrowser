#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-ports-and-keys.py — release-plan §1 "Ports and keys" on a finished build:
nothing on 0.0.0.0, one MCP port with a key, no debugging port at launch, an agent
server that answers only Sumo's own parts.

Test build, headless, own profile (build/test-profiles/ports-keys), at most 2 tabs.
A. Started as a user starts it (no debugging port typed in):
   1. netstat: every TCP listener of the test build's processes is on 127.0.0.1
   2. the MCP port: 401 without the key or with a wrong one, 404 off /mcp with it, MCP
      initialize and tools/list with it
   3. the agent server: 401 on every one of its ports without the launch key
   4. the private debugging channel: no /json answers, a wrong browser path is refused
   5. Claude Code drives Sumo through the MCP port with the key (claude -p, haiku): it
      reads the title of the local page the run opened (the title's token is not in its
      address, so an answer that only quotes the address fails)
   5b. an outside agent opening a site waits for the user's OK (consent/broker.ts,
      OUTSIDE_AGENTS_ID): no answer and no new tab while nobody answers
B. Started with a hand-typed --remote-debugging-port (the agents' way), twice:
   6. the hand-typed port answers as Chromium's own
   7. the extension holds the launch key; the agent server answers it and serves no /mcp
   8. the side panel page reaches the agent server, and again after a server restart
   8b. Settings' New key: the browser makes another, the old one is refused at once
   9. after the browser starts again (as after an update): a new launch key, the old one
      refused, the side panel reaches the server

Keys stay in this process: never printed, written only to a file Claude Code reads
and that is deleted at once. Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import http.client
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/ports-keys"
PAGES = sumo_cdp.SUMO + "/build/test-profiles/ports-keys-pages"
EXT = f"chrome-extension://{sumo_cdp.AGENT_EXTENSION_ID}"
OTHER_EXTENSION = os.path.join(os.path.dirname(os.path.abspath(__file__)), "testdata", "other-extension")
LOCAL = {"127.0.0.1", "::1"}
EXES = ("sumo.exe", "sumo_server.exe", "sumo-link.exe", "tor.exe", "llama-server.exe")

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def http_status(port, method, path, headers=None, body=None, timeout=8):
    """(status, headers, body) of one plain request; (0, {}, b'') if refused."""
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
        conn.request(method, path, body=body, headers=headers or {})
        r = conn.getresponse()
        data = r.read()
        hs = {k.lower(): v for k, v in r.getheaders()}
        conn.close()
        return r.status, hs, data
    except Exception:
        return 0, {}, b""


def ws_upgrade_status(port, path):
    """The status line's code of a WebSocket handshake on `path` (0 if none)."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=5) as s:
            s.sendall((f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\n"
                       "Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                       "Sec-WebSocket-Version: 13\r\n\r\n").encode())
            line = s.recv(256).split(b"\r\n", 1)[0].decode(errors="replace")
            return int(line.split()[1]) if line.startswith("HTTP/") else 0
    except Exception:
        return 0


def local_state():
    try:
        with open(PROFILE + "/Local State") as f:
            return json.load(f)
    except Exception:
        return {}


def server_prefs():
    return local_state().get("sumo", {}).get("server", {})


def wait_for(fn, timeout, step=2):
    end = time.time() + timeout
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return None


def server_pids(out):
    ps = (f"Get-CimInstance Win32_Process -Filter \"Name='sumo_server.exe'\" | Where-Object "
          f"{{ $_.ExecutablePath -like '{sumo_cdp.RUN_DIR_WIN}\\{out}\\*' }} | "
          f"ForEach-Object {{ $_.ProcessId }}")
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", ps], capture_output=True, text=True)
    return sorted(int(x) for x in r.stdout.split() if x.isdigit())


def mcp_post(port, key, message, session=None):
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    if key is not None:
        headers["Authorization"] = f"Bearer {key}"
    if session:
        headers["mcp-session-id"] = session
    return http_status(port, "POST", "/mcp", headers, json.dumps(message).encode())


def mcp_result(body):
    text = body.decode(errors="replace")
    for line in text.splitlines():  # an SSE answer: the data line
        if line.startswith("data:"):
            text = line[5:]
            break
    try:
        return json.loads(text).get("result") or {}
    except Exception:
        return {}


# --- A. as a user starts it ---------------------------------------------------------
def user_run(out, pages_port):
    # The run opens a local page: an outside agent may read it at once, while opening a site waits for the user's
    # OK in the chat panel, and nobody answers in a test. Its title and its file name are different tokens.
    title, page = "sumo-ports-" + secrets.token_hex(4), f"page-{secrets.token_hex(4)}.html"
    with open(f"{PAGES}/{page}", "w") as f:
        f.write(f"<!doctype html><title>{title}</title><h1>{title}</h1>")   # read either way: the same token
    page_url = f"http://127.0.0.1:{pages_port}/{page}"
    proc = sumo_cdp.launch(PROFILE, None, first_run=False, url=page_url)
    try:
        prefs = wait_for(lambda: (lambda p: p if p.get("mcp_key") and p.get("proxy_port") else None)(
            server_prefs()), 90)
        listeners = wait_for(lambda: (lambda ls: ls if any(e == "sumo_server.exe" for e, _a, _p in ls)
                                      else None)(all_listeners(out)), 90) or []
        time.sleep(5)
        listeners = all_listeners(out)
        off = [f"{e} {a}:{p}" for e, a, p in listeners if a not in LOCAL]
        exes = sorted({e for e, _a, _p in listeners})
        check("netstat: every listener of the test build on 127.0.0.1", bool(listeners) and not off,
              f"{len(listeners)} listeners ({', '.join(exes)})" if not off else "off 127.0.0.1: " + "; ".join(off))
        if not prefs:
            check("the MCP key made at first run (Local State)", False, "no sumo.server.mcp_key/proxy_port")
            return
        key, mcp = prefs["mcp_key"], int(prefs["proxy_port"])
        check("the MCP key made at first run (Local State)", key.startswith("sumo_") and len(key) == 48)
        browser_ports = sorted({p for e, _a, p in listeners if e == "sumo.exe"})
        server_ports = sorted({p for e, _a, p in listeners if e == "sumo_server.exe"})
        check("the MCP port is the browser's", mcp in browser_ports, f":{mcp}")

        init = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": {"protocolVersion": "2025-03-26", "capabilities": {},
                           "clientInfo": {"name": "verify-ports-and-keys", "version": "1"}}}
        st, hs, _ = mcp_post(mcp, None, init)
        check("MCP port: no key → 401", st == 401 and "bearer" in hs.get("www-authenticate", "").lower(),
              str(st))
        st, _, _ = mcp_post(mcp, "sumo_" + secrets.token_urlsafe(32)[:43], init)
        check("MCP port: a wrong key → 401", st == 401, str(st))
        st, _, _ = http_status(mcp, "GET", "/health", {"Authorization": f"Bearer {key}"})
        check("MCP port: only /mcp, even with the key (/health → 404)", st == 404, str(st))
        st, hs, body = mcp_post(mcp, key, init)
        session = hs.get("mcp-session-id")
        ok_init = st == 200 and "protocolVersion" in mcp_result(body)
        if ok_init:
            mcp_post(mcp, key, {"jsonrpc": "2.0", "method": "notifications/initialized"}, session)
        st2, _, body2 = mcp_post(mcp, key, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, session)
        tools = [t.get("name") for t in mcp_result(body2).get("tools", [])]
        check("MCP port: with the key, initialize and tools/list", ok_init and st2 == 200 and bool(tools),
              f"{len(tools)} tools")

        answered = []
        for p in server_ports:
            for path in ("/health", "/mcp", "/status"):
                st, _, _ = http_status(p, "GET", path)
                if 200 <= st < 400 or st == 404:
                    answered.append(f":{p}{path} {st}")
        check("agent server: every port refuses without the launch key", bool(server_ports) and not answered,
              f"ports {server_ports}" if not answered else "; ".join(answered))

        private = [p for p in browser_ports if p != mcp]
        bad = []
        for p in private:
            for path in ("/json/version", "/json/list", "/json", "/"):
                st, _, _ = http_status(p, "GET", path)
                if st not in (0, 404):
                    bad.append(f":{p}{path} {st}")
            st = ws_upgrade_status(p, "/devtools/browser/" + secrets.token_hex(32))
            if st == 101:
                bad.append(f":{p} a wrong browser path upgraded")
        check("no debugging port: the private channel answers no discovery, a wrong path is refused",
              bool(private) and not bad, f"{len(private)} port(s)" if not bad else "; ".join(bad))

        claude_code(mcp, key, title)
        outside_open_waits(mcp, key, pages_port)
    finally:
        sumo_cdp.close_browser(None, proc, out)


def all_listeners(out):
    return [(exe, a, p) for exe in EXES for a, p in sumo_cdp.process_ports(exe, out)]


def claude_code(mcp, key, title):
    claude = shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")
    if not os.path.exists(claude):
        check("Claude Code drives Sumo with the key", False, "no claude CLI on this box")
        return
    fd, cfg = tempfile.mkstemp(prefix="mcp-", suffix=".json", dir=PROFILE)
    try:
        with os.fdopen(fd, "w") as f:
            json.dump({"mcpServers": {"sumo": {"type": "http", "url": f"http://127.0.0.1:{mcp}/mcp",
                                               "headers": {"Authorization": f"Bearer {key}"}}}}, f)
        env = {k: v for k, v in os.environ.items() if k not in ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT")}
        prompt = "Use the sumo browser tools: read the title of the page that is open. Reply with the title only."
        r = subprocess.run([claude, "-p", prompt, "--model", "haiku", "--mcp-config", cfg,
                            "--strict-mcp-config", "--allowedTools", "mcp__sumo", "--max-turns", "10",
                            "--output-format", "text"], capture_output=True, text=True, timeout=300,
                           env=env, stdin=subprocess.DEVNULL)
        said = (r.stdout or r.stderr or "").strip().replace(key, "<key>")
        check("Claude Code drives Sumo with the key", title in said, said[-160:] if title not in said else "")
    except subprocess.TimeoutExpired:
        check("Claude Code drives Sumo with the key", False, "no answer in 300 s")
    finally:
        os.remove(cfg)


def outside_open_waits(mcp, key, pages_port):
    """An outside agent's tabs new with a site waits for the user's OK: no answer in 10 s and no tab opened (the
    request then ends, and its waiting card with it)."""
    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-03-26", "capabilities": {},
                       "clientInfo": {"name": "verify-ports-and-keys", "version": "1"}}}
    _, hs, _ = mcp_post(mcp, key, init)
    session = hs.get("mcp-session-id")
    mcp_post(mcp, key, {"jsonrpc": "2.0", "method": "notifications/initialized"}, session)

    def tabs(i, args, timeout):
        headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                   "Authorization": f"Bearer {key}", **({"mcp-session-id": session} if session else {})}
        msg = {"jsonrpc": "2.0", "id": i, "method": "tools/call", "params": {"name": "tabs", "arguments": args}}
        st, _, body = http_status(mcp, "POST", "/mcp", headers, json.dumps(msg).encode(), timeout=timeout)
        return st, " ".join(c.get("text", "") for c in mcp_result(body).get("content", []))

    _, before = tabs(2, {"action": "list"}, 20)
    st, said = tabs(3, {"action": "new", "url": f"http://127.0.0.1:{pages_port}/elsewhere.html",
                        "background": True}, 10)
    time.sleep(2)
    _, after = tabs(4, {"action": "list"}, 20)
    check("an outside agent opening a site waits for the user's OK: no answer in 10 s, no tab opened",
          st == 0 and bool(before) and after == before, f"answer {st} {said[:80]!r}; tabs {before!r} -> {after!r}")


# --- B. with a hand-typed debugging port ----------------------------------------------
def side_panel_status(port):
    """Loads the side panel page in the run's one tab (no new tab), then asks the
    agent server's /health from it (the page's own fetch, which adds the launch
    key). Returns the status code."""
    expr = ("(async () => { const p = await new Promise(r => chrome.sumo.getPref("
            "'sumo.server.mcp_port', x => r(x && x.value))); "
            "try { const r = await fetch('http://127.0.0.1:' + p + '/health'); return r.status } "
            "catch (e) { return 0 } })()")
    pg = sumo_cdp.page(port)
    try:
        if not sumo_cdp.evaluate(pg, "location.href", timeout=10).startswith(f"{EXT}/sidepanel.html"):
            sumo_cdp.navigate(pg, f"{EXT}/sidepanel.html", settle=5)
        return sumo_cdp.evaluate(pg, expr) or 0
    finally:
        pg.close()


def get_pref(port, name):
    pg = sumo_cdp.page(port)
    try:
        return sumo_cdp.evaluate(pg, f"new Promise(r => chrome.sumo.getPref({json.dumps(name)}, "
                                     f"p => r(p && p.value)))")
    finally:
        pg.close()


def new_mcp_key(port):
    """Settings' New key (screens/mcp-settings/mcp-key.ts makeNewMcpKey): clear the
    pref, the browser makes another. Checks the old key ends at once."""
    old = get_pref(port, "sumo.server.mcp_key")
    mcp = int(get_pref(port, "sumo.server.proxy_port") or 0)
    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-03-26", "capabilities": {},
                       "clientInfo": {"name": "verify-ports-and-keys", "version": "1"}}}
    before, _, _ = mcp_post(mcp, old, init)
    set_pref(port, "sumo.server.mcp_key", "")
    new = wait_for(lambda: (lambda k: k if isinstance(k, str) and k.startswith("sumo_") and k != old else None)(
        get_pref(port, "sumo.server.mcp_key")), 20, step=0.5)
    st_old, _, _ = mcp_post(mcp, old, init)
    st_new = 0
    for _ in range(30):  # the agent server restarts with the new key; the port answers 503 meanwhile
        st_new, _, _ = mcp_post(mcp, new, init) if new else (0, {}, b"")
        if st_new == 200:
            break
        time.sleep(2)
    check("New key: the browser makes another; the old one is refused at once, the new one works",
          before == 200 and bool(new) and st_old == 401 and st_new == 200,
          f"before {before}, old key after {st_old}, new key {st_new}")


def set_pref(port, name, value):
    pg = sumo_cdp.page(port)
    try:
        return sumo_cdp.evaluate(pg, f"new Promise(r => chrome.sumo.setPref({json.dumps(name)}, "
                                     f"{json.dumps(value)}, () => r(true)))")
    finally:
        pg.close()


def other_extension_is_refused(port):
    """An extension that is not Sumo's agent lists the "sumo" permission and asks
    chrome.sumo for the two keys."""
    ext = wait_for(lambda: next((t["url"].rsplit("/", 1)[0] for t in sumo_cdp.targets(port)
                                 if t.get("url", "").endswith("/sw.js") and not t["url"].startswith(EXT)), None),
                   30, step=1)
    if not ext:
        check("another extension gets no key from chrome.sumo", False, "the test extension did not load")
        return
    expr = ("new Promise(r => { if (!chrome.sumo) return r('no api'); const names = "
            "['sumo.server.launch_key', 'sumo.server.mcp_key']; const got = []; "
            "for (const n of names) chrome.sumo.getPref(n, p => { "
            "got.push(chrome.runtime.lastError ? 'refused' : 'answered'); "
            "if (got.length === names.length) r(got.join(' ')) }) })")
    pg = sumo_cdp.page(port)
    try:
        sumo_cdp.navigate(pg, f"{ext}/page.html", settle=3)
        got = sumo_cdp.evaluate(pg, expr, timeout=15)
    finally:
        pg.close()
    check("another extension gets no key from chrome.sumo", got in ("no api", "refused refused"), str(got))


def saved_secrets_are_sealed(server, key):
    """A provider key saved through the agent server is nowhere in its database's files as it is. The folder
    is the scratch one sumo_cdp gives every test launch."""
    folder = subprocess.run(["wslpath", "-u", os.environ["SUMO_DIR"]], capture_output=True,
                            text=True).stdout.strip() + "/db"
    marker = "sealed-check-" + os.urandom(12).hex()
    headers = {sumo_cdp.LAUNCH_KEY_HEADER: key, "Content-Type": "application/json",
               "Origin": f"chrome-extension://{sumo_cdp.AGENT_EXTENSION_ID}"}
    body = json.dumps({"type": "openai-compatible", "name": "Sealed check", "modelId": "m", "contextWindow": 8192,
                       "baseUrl": "http://127.0.0.1:9/v1", "apiKey": marker}).encode()
    st, _, _ = http_status(server, "PUT", "/providers/sealed-check", headers, body)
    check("a provider is saved through the agent server", st == 200, str(st))
    key_file = folder + "/secret.key"
    wrapped = open(key_file, "rb").read() if os.path.isfile(key_file) else b""
    check("the database key is kept beside the database, wrapped (not 64 hex characters)",
          len(wrapped) > 64 and not re.fullmatch(rb"[0-9a-f]{64}\s*", wrapped), f"{len(wrapped)} bytes")
    on_disk = b"".join(open(os.path.join(folder, n), "rb").read() for n in os.listdir(folder))
    check("the saved provider key is not in the database's files as it is", marker.encode() not in on_disk)
    http_status(server, "DELETE", "/providers/sealed-check", headers)


def agent_run(out, old_key=None):
    port = sumo_cdp.free_port(9440)
    proc = sumo_cdp.launch(PROFILE, port, first_run=False,
                           extra=() if old_key else (f"--load-extension={sumo_cdp.win_path(OTHER_EXTENSION)}",))
    try:
        ver = sumo_cdp.wait_cdp(port)
        label = "again (as after an update)" if old_key else "hand-typed"
        check(f"--remote-debugging-port {label}: Chromium's own server answers", "Browser" in ver)
        key = sumo_cdp.launch_key(port)
        server = sumo_cdp.agent_server_port(key, out)
        st, _, _ = http_status(server, "GET", "/health", {sumo_cdp.LAUNCH_KEY_HEADER: key})
        check(f"agent server {label}: answers the extension's launch key", st == 200, str(st))
        st, _, _ = http_status(server, "POST", "/mcp", {sumo_cdp.LAUNCH_KEY_HEADER: key,
                                                         "Content-Type": "application/json"}, b"{}")
        check(f"agent server {label}: serves no /mcp (the MCP port has it)", st == 404, str(st))
        if old_key:
            check("a new launch: a new launch key", key != old_key)
            st, _, _ = http_status(server, "GET", "/health", {sumo_cdp.LAUNCH_KEY_HEADER: old_key})
            check("a new launch: the old launch key is refused", st == 401, str(st))
            st = side_panel_status(port)
            check("side panel after the browser starts again", st == 200, str(st))
            return key

        other_extension_is_refused(port)
        saved_secrets_are_sealed(server, key)
        st = side_panel_status(port)
        check("side panel reaches the agent server", st == 200, str(st))
        # A server restart as Settings asks for one (MCP page, "Restart").
        before = server_pids(out)
        set_pref(port, "sumo.server.restart_requested", True)
        restarted = wait_for(lambda: (lambda now: now if now and now != before else None)(server_pids(out)), 120)
        sumo_cdp.agent_server_port(key, out)
        st = side_panel_status(port)
        check("side panel after a server restart", bool(restarted) and st == 200,
              f"server pid {before} → {restarted}, /health {st}")
        new_mcp_key(port)
        return key
    finally:
        sumo_cdp.close_browser(port, proc, out)


def main():
    out = sumo_cdp.out_name()
    srv = None
    try:
        sumo_cdp.kill_test_chrome(out)
        sumo_cdp.fresh_profile(PROFILE)
        shutil.rmtree(PAGES, ignore_errors=True)
        os.makedirs(PAGES)
        srv, pages_port = sumo_cdp.serve(PAGES)
        # First run makes the profile; the agent server starts on an existing one.
        port = sumo_cdp.free_port(9440)
        proc = sumo_cdp.launch(PROFILE, port)
        time.sleep(20)
        sumo_cdp.close_browser(port, proc, out)
        user_run(out, pages_port)
        key = agent_run(out)
        agent_run(out, old_key=key)
    except Exception as e:  # a harness failure is a FAIL, never a silent pass
        check("harness", False, repr(e)[:300])
    finally:
        if srv:
            srv.shutdown()
        sumo_cdp.kill_test_chrome(out)
    print(f"{'PASS' if not failures else 'FAIL'} ports and keys: {len(failures)} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
