#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-agent-update.py: a staged assistant release reaches a released Sumo by itself. On the unpacked public
installer, headless, on a test profile; the stage's own feeds and files, served on 127.0.0.1.

  1. the released Sumo runs a chat with its own assistant
  2. with the feeds up, its engine and its panel update by themselves while it is open
  3. History then lists the chat from before, for the desktop, in the panel itself, and a new chat works
  4. a phone sees its own chats
  5. all of it is still so after a restart

  SUMO_RUN_DIR=DIR verify-agent-update.py VERSION [SITE ASSETS]     DIR/<out dir> holds the unpacked installer;
                                                                    SITE, ASSETS: agent-release.sh's stage;
                                                                    SITE "live": the published update, no stand-in
Prints PASS/FAIL lines; exits 1 on any FAIL. About three minutes: the browser's first look for an update is timed.
"""
import glob
import http.server
import json
import os
import re
import shutil
import socketserver
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
TEST = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../../..")) + "/build/agent-update-test"
DATA = TEST + "/data"
os.makedirs(DATA, exist_ok=True)
os.environ["SUMO_DIR"] = subprocess.run(["wslpath", "-w", DATA], capture_output=True, text=True, check=True).stdout.strip()
import sumo_cdp  # noqa: E402

VERSION = sys.argv[1]
STAGE = sys.argv[2] if len(sys.argv) > 2 else sumo_cdp.SUMO + "/build/site/sumo"
ASSETS = sys.argv[3] if len(sys.argv) > 3 else sumo_cdp.SUMO + "/build/agent-release-assets"
SITE, PROFILE = TEST + "/site", TEST + "/profile"
EXT = sumo_cdp.agent_extension_id()
RUN_WIN = f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}"
ANSWER = "The assistant answers."
FAULT = re.compile(r"Unhandled Error|is not a function|must be a function|is not defined|Failed to persist")
OFFERED = 0  # when the update was offered
failures = []


def check(name, ok, detail=""):
    print(f"{time.strftime('%H:%M:%S')} {'PASS' if ok else 'FAIL'} {name}{': ' + str(detail) if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def wait_for(fn, seconds, step=2.0):
    end = time.time() + seconds
    while True:
        v = fn()
        if v or time.time() >= end:
            return v
        time.sleep(step)


# --- the stand-ins ----------------------------------------------------------
class Model(http.server.BaseHTTPRequestHandler):
    """An OpenAI-compatible model: one answer, with the name of the chat it is asked in (Sumo makes the title of it)."""

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        head = {"id": "c1", "created": 1, "model": "stand-in"}
        usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        message = {"role": "assistant", "content": f"{ANSWER} {' '.join(sorted(set(re.findall(r'Chat [0-9]', json.dumps(body)))))}"}
        if body.get("stream"):
            chunks = [{**head, "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": message, "finish_reason": None}]},
                      {**head, "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                       "usage": usage}]
            out, kind = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n", "text/event-stream"
        else:
            out = json.dumps({**head, "object": "chat.completion", "usage": usage,
                              "choices": [{"index": 0, "message": message, "finish_reason": "stop"}]})
            kind = "application/json"
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out.encode())

    def log_message(self, *a):
        pass


class Files(http.server.SimpleHTTPRequestHandler):
    """The site's /sumo/ folder."""

    def __init__(self, *a, **k):
        super().__init__(*a, directory=SITE, **k)

    def translate_path(self, path):
        return super().translate_path(path[len("/sumo"):] if path.startswith("/sumo/") else path)

    def log_message(self, *a):
        pass


def serve(handler, cert=None):
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    srv.daemon_threads = True
    if cert:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cert)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv.server_address[1]


def offer():
    """The stage's feeds, with only the download address changed to the stand-in."""
    for feed in ("server/appcast.xml", "extensions/update-manifest.xml", "extensions/extensions.json"):
        text = open(f"{STAGE}/{feed}").read()
        text = re.sub(r"https://github\.com/[^\"]*/", "https://amplifiedarchitect.com/sumo/assets/", text)
        if feed.startswith("server"):
            text = text.replace("https://amplifiedarchitect.com/sumo/", f"http://127.0.0.1:{FEED}/")
        os.makedirs(os.path.dirname(f"{SITE}/{feed}"), exist_ok=True)
        open(f"{SITE}/{feed}", "w").write(text)


# --- the browser ------------------------------------------------------------
def engines():
    """(path, process id) of this test's engine processes."""
    out = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter "
                          "\"Name='sumo_server.exe'\" | % { \"$($_.ExecutablePath)|$($_.ProcessId)\" }"],
                         capture_output=True, text=True).stdout.splitlines()
    mine = (RUN_WIN.lower() + "\\", sumo_cdp.win_path(TEST).lower() + "\\")
    return [tuple(p.strip().rsplit("|", 1)) for p in out if p.strip().lower().startswith(mine)]


class Sumo:
    def __init__(self):
        self.port = sumo_cdp.free_port(9720)
        published = STAGE == "live" and OFFERED
        self.proc = sumo_cdp.launch(PROFILE, self.port, first_run=False, log_file=TEST + "/browser.log", extra=() if published else (
            f"--sumo-server-appcast-url=http://127.0.0.1:{FEED}/server/appcast.xml",
            f"--host-resolver-rules=MAP amplifiedarchitect.com 127.0.0.1:{SECURE}", "--ignore-certificate-errors"))
        sumo_cdp.wait_cdp(self.port, 90)
        # The phone's own browser is this one: its port is what SumoLink would pass on.
        self.phone = {"X-Sumo-Phone-Cdp": str(self.port), "X-Sumo-Phone-Device": "phone-a"}
        self.find_engine()

    def find_engine(self):
        self.key = sumo_cdp.launch_key(self.port)
        self.server = wait_for(self._engine_port, 90)
        if not self.server:
            raise RuntimeError(f"no engine answers: {engines()}")

    def _engine_port(self):
        ids = ",".join(pid for _, pid in engines())
        if not ids:
            return None
        ports = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", f"Get-NetTCPConnection -State Listen -OwningProcess {ids} "
                                "-ErrorAction SilentlyContinue | % { $_.LocalPort }"], capture_output=True, text=True).stdout.split()
        for p in ports:
            self.server = int(p)
            try:
                if self.call("GET", "/health")[0] == 200:
                    return self.server
            except OSError:
                pass
        return None

    def call(self, method, path, body=None, headers=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.server}{path}", method=method,
                                     data=None if body is None else json.dumps(body).encode(),
                                     headers={sumo_cdp.LAUNCH_KEY_HEADER: self.key, "Origin": f"chrome-extension://{EXT}",
                                              "Content-Type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode()

    def chat(self, text, headers=None):
        """A chat with one message; its id when it answered."""
        chat = str(uuid.uuid4())
        code, out = self.call("POST", "/chat", {"conversationId": chat, "message": text}, headers)
        return chat if code == 200 and ANSWER in out else None

    def history(self, headers=None):
        code, out = self.call("GET", "/conversations", headers=headers)
        return [c["id"] for c in json.loads(out)["conversations"]] if code == 200 else f"{code} {out[:160]}"

    def worker(self, expr):
        for t in sumo_cdp.targets(self.port):
            if t.get("type") == "service_worker" and t.get("url", "").startswith(f"chrome-extension://{EXT}/"):
                sw = sumo_cdp.Cdp(t["webSocketDebuggerUrl"])
                try:
                    return sumo_cdp.evaluate(sw, expr)
                finally:
                    sw.close()
        return None

    def panel_version(self):
        return self.worker("chrome.runtime.getManifest().version")

    def panel_history(self, *titles):
        """What the panel's History page shows."""
        page = sumo_cdp.page(self.port)
        sumo_cdp.navigate(page, f"chrome-extension://{EXT}/sidepanel.html#/history", settle=2)
        text = lambda: sumo_cdp.evaluate(page, "document.body.innerText") or ""  # noqa: E731
        ok = wait_for(lambda: all(t in text() for t in titles), 25, 1)
        shown = " / ".join(text().split("\n"))[:200]
        sumo_cdp.navigate(page, "about:blank", settle=0)
        page.close()
        return bool(ok), shown

    def close(self):
        sumo_cdp.close_browser(self.port, self.proc)
        wait_for(lambda: not engines(), 30)


def updated():
    marker = PROFILE + "/.sumo/current_version"
    return (os.path.exists(marker) and open(marker).read().strip() == VERSION
            and bool(engines()) and all(f"\\.sumo\\versions\\{VERSION}\\" in p for p, _ in engines()))


def faults():
    """Internal errors in the engine's log since the update was offered."""
    logs = glob.glob(PROFILE + "/.sumo/**/sumo-server.log", recursive=True) + glob.glob(DATA + "/**/sumo-server.log", recursive=True)
    lines = [line for log in logs for line in open(log, errors="replace")]
    after = [line for line in lines if (m := re.search(r'"time":(\d+)', line)) and int(m.group(1)) >= OFFERED * 1000]
    return len(after), [line[:300] for line in after if FAULT.search(line)]


def main():
    global OFFERED
    global FEED, SECURE
    for folder in (SITE, PROFILE, DATA):
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
    cert = TEST + "/stand-in.pem"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj",
                    "/CN=amplifiedarchitect.com", "-keyout", cert, "-out", cert], check=True, capture_output=True)
    FEED, SECURE, model = serve(Files), serve(Files, cert), serve(Model)
    os.symlink(ASSETS, SITE + "/assets")

    sumo = Sumo()
    try:
        was = sumo.panel_version()
        sumo.call("PUT", "/providers/p1", {"type": "openai-compatible", "name": "Stand-in", "modelId": "stand-in",
                                           "baseUrl": f"http://127.0.0.1:{model}/v1", "contextWindow": 32000, "apiKey": "none"})
        sumo.call("PUT", "/providers/default", {"providerId": "p1"})
        old, old_phone = sumo.chat("Chat 1"), sumo.chat("Phone chat", sumo.phone)
        check(f"1 the released Sumo's own assistant ({was}) answers a chat", bool(old and old_phone))
        print(f"         its History: {sumo.history()}", flush=True)
    finally:
        sumo.close()

    if STAGE != "live":
        offer()
    OFFERED = time.time()
    sumo = Sumo()
    try:
        started = time.time()
        check(f"2 the engine updates itself to {VERSION} while Sumo is open", wait_for(updated, 240),
              f"{time.time() - started:.0f} s after the start, {[p for p, _ in engines()]}")
        found = sumo.worker("new Promise(r => chrome.runtime.requestUpdateCheck((s, d) => r(s + ' ' + (d && d.version || ''))))")
        now = wait_for(lambda: sumo.panel_version() == VERSION, 90)
        check(f"2 the panel updates itself to {VERSION}", bool(now), f"{found}; now {sumo.panel_version()}")
        sumo.find_engine()
        ids = sumo.history()
        check("3 History lists the chat from before the update", old in ids, ids)
        new = sumo.chat("Chat 2")
        ids = sumo.history()
        check("3 a new chat answers and is listed first", bool(new) and ids[:1] == [new], ids)
        check("3 the panel's History shows both", *sumo.panel_history("Chat 1", "Chat 2"))
        own = sumo.history(sumo.phone)
        check("4 a phone's History lists its own chat, and only that", own == [old_phone], own)
    finally:
        sumo.close()

    sumo = Sumo()
    try:
        check("5 after a restart both are still the new ones", updated() and sumo.panel_version() == VERSION,
              f"panel {sumo.panel_version()}, {[p for p, _ in engines()]}")
        ids = sumo.history()
        check("5 History lists both chats", old in ids and new in ids, ids)
        check("5 the panel's History shows both", *sumo.panel_history("Chat 1", "Chat 2"))
    finally:
        sumo.close()
    lines, bad = faults()
    check("5 no internal error in the engine's log", lines > 0 and not bad, bad or f"{lines} lines read")
    print("RESULT: " + ("all passed" if not failures else f"{len(failures)} FAILED"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
