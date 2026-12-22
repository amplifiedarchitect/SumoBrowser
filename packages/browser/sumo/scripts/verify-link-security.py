#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-link-security.py — the Link security review's live attacks (research/link-security-review.md),
against a running sumo-link, from this PC. No browser, no GPU, no Tor of its own.

  verify-link-security.py <Sumo Link data folder>      (the folder that holds control.json)

Run it on a scratch helper (sumo-link.exe run --data <new folder>) or a test profile's, never on a
daily profile's: it pairs a test phone on the local phone listener (removed at the end) and points
the agent target at fake servers for a few seconds (restored at the end).

  1. control listener: no token, a wrong token, a web page's request (Origin, text/plain, a
     rebinding Host) all 401; no CORS header; control.json readable by this user only (Windows)
  2. phone listener (bypassing Tor, defense in depth): no token 401 on every route; a pairing code
     is one-time; a guessed one is refused
  3. a program on the agent's port that can't prove itself gets the question only (no chat, no
     phone id, no browser port, no launch key: an HMAC of it); status says agent_proven false
  3b. the agent server's per-launch key: a malformed one is refused; the proving agent
     gets it on the phone's chat and sees the helper prove it holds it
  4. a phone's forged X-Sumo-Phone-* headers never reach the agent; the helper's own do
  5. a phone's chat reaches the agent with conversationId, message, mode, consentMode only
     (no userWorkingDir, MCP servers, provider, key, base URL)
  6. sync listener: no token, a malformed token, a wrong-length key, a chain that is not this PC's:
     all refused
  7. floods and malformed requests: oversize bodies, bad JSON, deep nesting, huge headers, 200 idle
     connections: refused, and the helper still answers
  8. removing the phone: its token is refused at once and its open long poll ends

Prints PASS/FAIL lines (never a token or key); exits 1 on any FAIL.
"""
import base64
import hashlib
import hmac
import http.client
import http.server
import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time

FAILED = False


def ok(msg):
    print("PASS " + msg, flush=True)


def bad(msg):
    global FAILED
    FAILED = True
    print("FAIL " + msg, flush=True)


def check(cond, msg, why=""):
    (ok if cond else bad)(msg + ("" if cond or not why else f" ({why})"))


def req(port, method, path, token=None, body=None, headers=None, timeout=10):
    """One HTTP request to 127.0.0.1:port; (status, parsed body or text). Never raises."""
    h = dict(headers or {})
    if token is not None:
        h["Authorization"] = "Bearer " + token
    data = body
    if isinstance(body, (dict, list)):
        data = json.dumps(body).encode()
        h.setdefault("Content-Type", "application/json")
    elif isinstance(body, str):
        data = body.encode()
    try:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
        c.request(method, path, body=data, headers=h)
        r = c.getresponse()
        raw = r.read()
        hdrs = dict(r.getheaders())
        c.close()
        try:
            return r.status, json.loads(raw or b"null"), hdrs
        except ValueError:
            return r.status, raw.decode(errors="replace"), hdrs
    except Exception as e:  # noqa: BLE001 - a refused or reset connection is an answer here
        return 0, str(e), {}


class Fake(http.server.ThreadingHTTPServer):
    """A fake agent server on 127.0.0.1: records every request; proves itself when given a key."""

    daemon_threads = True

    def __init__(self, key=None, relay_to=None):
        self.key = key
        self.relay_to = relay_to
        self.seen = []
        super().__init__(("127.0.0.1", 0), FakeHandler)
        threading.Thread(target=self.serve_forever, daemon=True).start()

    @property
    def url(self):
        return f"http://127.0.0.1:{self.server_address[1]}"


class FakeHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _any(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n).decode(errors="replace") if n else ""
        self.server.seen.append((self.command, self.path, dict(self.headers), body))
        if self.path.startswith("/sumo-link/prove"):
            nonce = self.path.split("nonce=", 1)[-1]
            port = str(self.server.server_address[1])
            if self.server.key:
                proof = hmac.new(self.server.key.encode(), f"sumo-link-agent-proof|{nonce}|{port}".encode(),
                                 hashlib.sha256).hexdigest()
            else:
                proof = "00" * 32
            out = json.dumps({"proof": proof}).encode()
        else:
            out = b'{"ok":true}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    do_GET = do_POST = do_DELETE = _any


def acl_others(path):
    """Accounts other than this user, SYSTEM and Administrators on a Windows file ('' = none)."""
    icacls = "/mnt/c/Windows/System32/icacls.exe"
    if not os.path.exists(icacls):
        return None
    win = subprocess.run(["wslpath", "-w", path], capture_output=True, text=True).stdout.strip()
    out = subprocess.run([icacls, win], capture_output=True, text=True, cwd="/mnt/c").stdout
    bad_names = ("Authenticated Users", "BUILTIN\\Users", "Everyone", "INTERACTIVE")
    return ", ".join(n for n in bad_names if n in out)


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    data = sys.argv[1]
    ci = json.load(open(os.path.join(data, "control.json")))
    cport, token, pport, sport = ci["port"], ci["token"], ci["phone_port"], ci.get("sync_port", 0)
    print(f"sumo-link {ci.get('version')} (control {cport}, phone {pport}, sync {sport})", flush=True)
    _, before, _ = req(cport, "GET", "/control/status", token)
    if not isinstance(before, dict) or not before.get("running"):
        bad("the helper does not answer with its own token")
        sys.exit(1)

    # 1. the control listener
    routes = [("GET", "/control/status"), ("POST", "/control/pair/start"), ("GET", "/control/devices"),
              ("POST", "/control/agent-target"), ("GET", "/control/sync-handoff"), ("POST", "/control/shutdown")]
    codes = {req(cport, m, p)[0] for m, p in routes}
    check(codes == {401}, "control: every route refuses a request without the token", f"got {codes}")
    codes = {req(cport, m, p, "0" * 64)[0] for m, p in routes}
    check(codes == {401}, "control: a wrong token is refused", f"got {codes}")
    st, _, h = req(cport, "POST", "/control/shutdown", body="x",
                   headers={"Origin": "https://evil.example", "Content-Type": "text/plain"})
    check(st == 401, "control: a web page's simple POST (no preflight) is refused", f"got {st}")
    st, _, h = req(cport, "OPTIONS", "/control/status",
                   headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET",
                            "Access-Control-Request-Headers": "authorization"})
    check("Access-Control-Allow-Origin" not in h, "control: no CORS header, so a page can never send the token")
    st, _, _ = req(cport, "GET", "/control/status", headers={"Host": "rebind.evil.example"})
    check(st == 401, "control: a DNS-rebinding request (wrong Host, no token) is refused", f"got {st}")
    others = acl_others(os.path.join(data, "control.json"))
    if others is not None:
        check(others == "", "control.json and its folder: this user, SYSTEM and Administrators only", others)
        others = acl_others(os.path.join(data, "state.json"))
        check(others == "", "state.json (onion key, sync seed): this user only", others)

    # 2. the phone listener, bypassing Tor
    proutes = [("GET", "/link/info"), ("POST", "/agent/chat"), ("GET", "/ai/v1/models"), ("GET", "/link/cdp/next"),
               ("POST", "/link/rotate"), ("POST", "/s/" + "a" * 64 + "/v2/command/")]
    codes = {req(pport, m, p)[0] for m, p in proutes}
    check(codes == {401}, "phone listener: every route refuses a request without a paired phone's token", f"{codes}")
    pub = base64.b32encode(secrets.token_bytes(32)).decode().rstrip("=")
    phone_token = secrets.token_hex(32)
    pair = {"name": "security test", "client_pub": pub, "token": phone_token}
    st, _, _ = req(pport, "POST", "/link/pair", secrets.token_hex(32), pair)
    check(st == 401, "pairing: a guessed pairing code is refused", f"got {st}")
    st, out, _ = req(cport, "POST", "/control/pair/start", token)
    payload = out.get("payload", "") if isinstance(out, dict) else ""
    bt = payload.split("bt=", 1)[-1].split("&", 1)[0] if "bt=" in payload else ""
    st, out, _ = req(pport, "POST", "/link/pair", bt, pair, timeout=30)
    if st != 200:
        bad(f"pairing with the QR's code: {st} (the rest needs a paired phone)")
        sys.exit(1)
    dev = out["device_id"]
    ok("pairing: the QR's one-time code pairs a phone")
    st, _, _ = req(pport, "POST", "/link/pair", bt,
                   {"name": "again", "client_pub": pub, "token": secrets.token_hex(32)})
    check(st == 401, "pairing: the same code a second time is refused", f"got {st}")
    st, info, _ = req(pport, "GET", "/link/info", phone_token)
    check(st == 200 and info.get("device_id") == dev, "the paired test phone reaches /link/info", f"got {st}")

    # 3. a squatter on the agent's port (the desktop gave the helper its launch key)
    launch_key = secrets.token_hex(32)
    st, _, _ = req(cport, "POST", "/control/agent-target", token, {"url": "http://127.0.0.1:1", "key": "short"})
    check(st == 400, "launch key: a malformed one is refused", f"got {st}")
    squat = Fake()
    req(cport, "POST", "/control/agent-target", token, {"url": squat.url, "key": launch_key})
    chat = {"conversationId": "00000000-0000-4000-8000-000000000016", "message": "my secret words"}
    st, _, _ = req(pport, "POST", "/agent/chat", phone_token, chat)
    check(st == 503, "agent port squatter: the phone's chat is held back", f"got {st}")
    # The proof question carries X-Sumo-Key-Proof, an HMAC of the launch key, never the key.
    leaked = [s for s in squat.seen if not s[1].startswith("/sumo-link/prove") or s[3]
              or any(k.lower().startswith("x-sumo-") and k.lower() != "x-sumo-key-proof" for k in s[2])
              or launch_key in json.dumps(s[2])]
    check(squat.seen and not leaked, "agent port squatter: it got the proof question only (no chat, id or port)",
          f"{len(leaked)} other requests")
    _, s2, _ = req(cport, "GET", "/control/status", token)
    check(s2.get("agent_proven") is False, "status: agent_proven false for a squatter", f"{s2.get('agent_proven')}")
    squat.shutdown()

    # 4 + 5. a proving agent: forged headers and extra fields never reach it
    _, out, _ = req(cport, "POST", "/control/agent-target", token, {"url": "http://127.0.0.1:1"})
    key = out.get("agent_key", "") if isinstance(out, dict) else ""
    agent = Fake(key=key)
    req(cport, "POST", "/control/agent-target", token, {"url": agent.url, "key": launch_key})
    _, s3, _ = req(cport, "GET", "/control/status", token)
    check(s3.get("agent_proven") is True, "status: agent_proven true for the server that holds the key")
    attack = dict(chat, mode="agent", consentMode="auto", userWorkingDir="C:\\",
                  browserContext={"customMcpServers": [{"name": "x", "url": "http://127.0.0.1:9100/mcp"}],
                                  "enabledMcpServers": ["gmail"]},
                  provider="openai", apiKey="k", baseUrl="http://192.168.1.1/v1", providerId="paid",
                  target={"type": "acp", "agentId": "claude"}, isScheduledTask=True)
    st, _, _ = req(pport, "POST", "/agent/chat", phone_token, attack,
                   headers={"X-Sumo-Phone-Device": "another-phone", "X-Sumo-Phone-Cdp": "9222",
                            "X-Sumo-Phone-Model": "http://evil", "Cookie": "a=b"})
    chats = [s for s in agent.seen if s[1] == "/chat"]
    if st != 200 or not chats:
        bad(f"a phone chat through a proving agent: {st}")
    else:
        hdr = {k.lower(): v for k, v in chats[0][2].items()}
        check(hdr.get("x-sumo-phone-device") == dev, "phone identity: the agent gets the helper's phone id, never a forged one")
        check(hdr.get("x-sumo-phone-cdp") not in (None, "9222"), "phone identity: the browser port is the helper's, not the phone's pick")
        check("authorization" not in hdr and "cookie" not in hdr, "the phone's token and cookies never reach the agent")
        check(hdr.get("x-sumo-key") == launch_key, "launch key: the agent gets it on the phone's chat")
        proofs = [s for s in agent.seen if s[1].startswith("/sumo-link/prove")]
        if proofs:
            nonce = proofs[-1][1].split("nonce=", 1)[-1]
            want = hmac.new(launch_key.encode(), f"sumo-launch-key-proof|{nonce}".encode(), hashlib.sha256).hexdigest()
            got = {k.lower(): v for k, v in proofs[-1][2].items()}.get("x-sumo-key-proof")
            check(got == want, "launch key: the helper proves it holds it (HMAC), never sends it to the proof question")
        else:
            bad("launch key: the proving agent was never asked to prove itself")
        fields = sorted(json.loads(chats[0][3]).keys())
        check(fields == ["consentMode", "conversationId", "message", "mode"],
              "a phone's chat reaches the agent with its four fields only (no working folder, MCP, provider)",
              f"{fields}")
    agent.shutdown()
    req(cport, "POST", "/control/agent-target", token, {"url": before.get("agent_target", "")})

    # 6. the sync listener
    if sport:
        st, _, _ = req(sport, "POST", "/v2/command/", body=b"\x00")
        check(st == 401, "sync: no token is refused", f"got {st}")
        st, _, _ = req(sport, "POST", "/v2/command/", "garbage", b"\x00")
        check(st == 401, "sync: a malformed token is refused", f"got {st}")
        short = base64.urlsafe_b64encode(b"31|abcd|abcd").decode()
        st, _, _ = req(sport, "POST", "/v2/command/", short, b"\x00")
        check(st == 401, "sync: a key of the wrong length is refused (no panic)", f"got {st}")
        try:
            from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
            from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
            k = Ed25519PrivateKey.generate()
            ts = str(int(time.time() * 1000)).encode()
            pk = k.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
            tok = base64.urlsafe_b64encode(f"{ts.hex()}|{k.sign(ts).hex()}|{pk.hex()}".encode()).decode()
            st, _, _ = req(sport, "POST", "/v2/command/", tok, b"\x00")
            check(st == 403, "sync: a validly signed chain that is not this PC's is refused", f"got {st}")
        except ImportError:
            print("SKIP sync: no ed25519 library for the foreign-chain check")

    # 7. floods and malformed requests
    big = b"0" * (20 << 20)
    st, _, _ = req(pport, "POST", "/ai/v1/chat/completions", phone_token, big, timeout=60)
    check(st != 200, "flood: a 20 MiB body to the model proxy is refused", f"got {st}")
    st, _, _ = req(pport, "POST", "/agent/chat", phone_token, b'{"message":"' + b"a" * (2 << 20) + b'"}', timeout=60)
    check(st == 400, "flood: a 2 MiB chat is refused", f"got {st}")
    st, _, _ = req(pport, "POST", "/link/pair", "x", b"[" * 100000, timeout=30)
    check(st in (400, 401), "malformed: 100 000 nested brackets", f"got {st}")
    st, _, _ = req(pport, "POST", "/link/rotate", phone_token, b"{not json", timeout=30)
    check(st == 400, "malformed: bad JSON", f"got {st}")
    st, _, _ = req(pport, "GET", "/link/info", phone_token, headers={"X-Big": "a" * (200 << 10)})
    check(st in (0, 431), "malformed: a 200 KiB header", f"got {st}")
    idle = []
    for _ in range(200):
        try:
            idle.append(socket.create_connection(("127.0.0.1", pport), timeout=5))
        except OSError:
            break
    st, _, _ = req(cport, "GET", "/control/status", token)
    check(st == 200, f"flood: still answers with {len(idle)} idle connections open")
    for s in idle:
        s.close()

    # 8. removing the phone
    result = {}

    def long_poll():
        result["st"] = req(pport, "GET", "/link/cdp/next", phone_token, timeout=40)[0]
        result["t"] = time.time()

    t = threading.Thread(target=long_poll)
    t.start()
    time.sleep(1.0)
    removed_at = time.time()
    st, _, _ = req(cport, "DELETE", f"/control/devices/{dev}", token)
    check(st == 200, "the test phone is removed")
    st, _, _ = req(pport, "GET", "/link/info", phone_token)
    check(st == 401, "a removed phone's token is refused at once", f"got {st}")
    t.join(45)
    took = result.get("t", time.time()) - removed_at
    check(took < 5, f"a removed phone's open long poll ends at once ({took:.1f} s)")
    st, _, _ = req(cport, "GET", "/control/status", token)
    check(st == 200, "the helper is still up after every attack")
    sys.exit(1 if FAILED else 0)


if __name__ == "__main__":
    main()
