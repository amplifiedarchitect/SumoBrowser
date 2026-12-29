#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-link-computers.py: two computers linked with a code, each a real Sumo on its own system with its own profile, over the
real Tor. Everything is done as a person does it, in the settings page and the panel; no check sets SumoLink up by hand.

  1. a computer with no assistant shows a code; the other one links, has SumoLink as its default provider, and both say what is missing
  2. a local model is added on the host: the linked computer's assistant answers with it, with no click
  3. the host changes to a cloud model: the linked computer's assistant answers with that
  4. nothing of the host is on the linked computer, or the reverse
  5. sync: asked on one side, nothing syncs; approved on the other, everything syncs both ways; no import prompt
  6. both restart: still linked, the assistant answers, sync goes on
  7. the host turns that computer's sync off: nothing more arrives, each keeps what it has; asked and approved again, it syncs again
  8. unlinked: SumoLink leaves the providers

  verify-link-computers.py --windows DIR --linux DIR [--host windows|linux] [--local URL MODEL]
        DIR: an unpacked Sumo. --local: a real llama.cpp server in place of the stand-in.
  verify-link-computers.py ... --old-windows DIR --old-linux DIR
        only the update: linked and synced by those older versions, then opened with the new ones.
Prints PASS/FAIL lines; exits 1 on any FAIL. Headless; stops only what it started."""
import argparse
import base64
import http.server
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time

import websocket

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

EXT = sumo_cdp.agent_extension_id()
WORK = sumo_cdp.SUMO + "/build/test-profiles/link-computers"
RUN_KEY = r"Software\SumoLinkComputersTest\Run"
TAG = secrets.token_hex(4)
SETTINGS = f"chrome-extension://{EXT}/app.html#/settings/advanced"
PROVIDERS = f"chrome-extension://{EXT}/app.html#/settings/ai"
PORT = 9740
PANEL = f"chrome-extension://{EXT}/sidepanel.html"
ASK = "Approve sync on your host for sync to work."
failures = []


def check(name, ok, detail=""):
    print(f"{time.strftime('%T')} {'PASS' if ok else 'FAIL'} {name}{': ' + str(detail)[:400] if detail else ''}", flush=True)
    if not ok:
        failures.append(name)
    return bool(ok)


def wait_for(fn, seconds, step=1.0):
    end = time.time() + seconds
    while True:
        try:
            v = fn()
        except Exception:  # a page between two states
            v = None
        if v or time.time() >= end:
            return v
        time.sleep(step)


class Model(http.server.BaseHTTPRequestHandler):
    """Two models: a local OpenAI-compatible one, and a cloud one that speaks Anthropic's API with signed reasoning."""
    LOCAL, CLOUD = f"local answer {TAG}", f"cloud answer {TAG}"

    def log_message(self, *a):
        pass

    def send(self, body, kind="application/json"):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.send(b'{"object":"list","data":[{"id":"stand-in-local","object":"model"}]}')

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or "{}")
        if self.path.endswith("/messages"):
            return self.cloud(body)
        head = {"id": "c1", "created": 1, "model": "stand-in-local"}
        usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        message = {"role": "assistant", "content": self.LOCAL}
        if not body.get("stream"):
            return self.send(json.dumps({**head, "object": "chat.completion", "usage": usage, "choices": [
                {"index": 0, "message": message, "finish_reason": "stop"}]}).encode())
        chunks = [{**head, "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": message, "finish_reason": None}]},
                  {**head, "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                   "usage": usage}]
        self.send(("".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n").encode(), "text/event-stream")

    def cloud(self, body):
        usage = {"input_tokens": 1, "output_tokens": 1}
        head = {"id": "m1", "type": "message", "role": "assistant", "model": "stand-in-cloud", "stop_sequence": None}
        blocks = [{"type": "thinking", "thinking": "", "signature": ""}, {"type": "text", "text": ""}]
        deltas = [[{"type": "thinking_delta", "thinking": "hm"}, {"type": "signature_delta", "signature": "c2ln"}],
                  [{"type": "text_delta", "text": self.CLOUD}]]
        if not body.get("stream"):
            return self.send(json.dumps({**head, "content": [{"type": "text", "text": self.CLOUD}], "stop_reason": "end_turn",
                                         "usage": usage}).encode())
        events = [{"type": "message_start", "message": {**head, "content": [], "stop_reason": None, "usage": usage}}]
        for i, block in enumerate(blocks):
            events += [{"type": "content_block_start", "index": i, "content_block": block},
                       *({"type": "content_block_delta", "index": i, "delta": d} for d in deltas[i]),
                       {"type": "content_block_stop", "index": i}]
        events += [{"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 1}},
                   {"type": "message_stop"}]
        self.send("".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode(), "text/event-stream")


class Computer:
    """One Sumo: its folder, its profile and the assistant's data, all this test's own."""

    def __init__(self, system, folder):
        self.name, self.windows, self.folder = system, system == "windows", os.path.abspath(folder)
        self.home = f"{WORK}/{system}"
        self.profile, self.data = self.home + "/profile", self.home + "/assistant"
        os.makedirs(self.profile)
        os.makedirs(self.data)
        os.makedirs(self.home + "/autostart")
        self.proc = self.pg = None
        self.closed = 0

    def start(self, folder=None):
        self.folder = os.path.abspath(folder or self.folder)
        path = sumo_cdp.win_path if self.windows else str
        self.port = sumo_cdp.free_port(PORT, 30) if self.windows else linux_port(PORT + 40)
        env = {**os.environ, "SUMO_DIR": path(self.data)}
        if self.windows:
            env["WSLENV"] = ":".join([n for n in env.get("WSLENV", "").split(":") if n and n != "SUMO_DIR"] + ["SUMO_DIR"])
        self.proc = subprocess.Popen(
            [self.folder + ("/sumo.exe" if self.windows else "/sumo"), "--headless=new", "--mute-audio", "--disable-gpu",
             "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--window-size=1280,1400",
             f"--remote-debugging-port={self.port}", "--remote-allow-origins=*", f"--user-data-dir={path(self.profile)}",
             "--enable-logging", f"--log-file={path(self.home + '/browser.log')}",
             f"--sumo-link-test-run-key={RUN_KEY if self.windows else self.home + '/autostart'}", "about:blank"],
            cwd=self.folder, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            start_new_session=True)
        sumo_cdp.wait_cdp(self.port, 90)
        self.pg = sumo_cdp.page(self.port)
        if not wait_for(lambda: self.go(SETTINGS, 2) or self.js("!!(chrome.sumo && chrome.sumo.getPref)"), 60):
            raise RuntimeError(f"{self.name}: the assistant did not load")

    def stop(self):
        """As a person closes Sumo; then it is gone, and its helper with it."""
        if not self.proc:
            return True
        try:
            b = sumo_cdp.browser(self.port)
            b.ws.send('{"id": 1, "method": "Browser.close"}')
            b.close()
        except Exception:
            pass
        try:
            self.proc.wait(40)
        except subprocess.TimeoutExpired:
            pass
        self.proc = self.pg = None
        gone = wait_for(lambda: not self.programs(), 30, 2)
        for pid in self.programs():
            self.kill(pid)
        return gone

    def programs(self):
        """The programs whose command line names this test's profile."""
        if not self.windows:
            r = subprocess.run(["pgrep", "-f", self.profile], capture_output=True, text=True).stdout.split()
            return [p for p in r if int(p) != os.getpid()]
        want = sumo_cdp.win_path(self.profile).lower()
        out = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='sumo.exe' OR "
                              "Name='sumo-link.exe' OR Name='tor.exe'\" | % { \"$($_.ProcessId)`t$($_.CommandLine)\" }"],
                             capture_output=True, text=True).stdout
        return [ln.split("\t")[0].strip() for ln in out.splitlines() if want in ln.lower()]

    def kill(self, pid):
        subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", f"Stop-Process -Force -Id {pid}"] if self.windows else ["kill", str(pid)],
                       capture_output=True)

    # --- what a person does and sees ---
    def go(self, url, settle=4):
        try:
            self.pg.call("Page.enable")
        except websocket.WebSocketConnectionClosedException:
            self.next_tab()
            self.pg.call("Page.enable")
        self.pg.call("Page.navigate", {"url": "about:blank"})
        self.pg.call("Page.navigate", {"url": url})
        time.sleep(settle)

    def js(self, expr, timeout=60):
        try:
            return sumo_cdp.evaluate(self.pg, expr, timeout=timeout)
        except websocket.WebSocketConnectionClosedException:
            self.next_tab()
            self.go(SETTINGS)
            return sumo_cdp.evaluate(self.pg, expr, timeout=timeout)

    def next_tab(self):
        """The browser closed this tab: counted, and the test goes on in one that is left."""
        if not self.proc or self.proc.poll() is not None:
            raise RuntimeError(f"{self.name}: the browser is gone")
        self.closed += 1
        self.pg = sumo_cdp.page(self.port)

    def text(self):
        return self.js("document.body.innerText") or ""

    def click(self, label, seconds=20):
        """The button with that label, once it can be clicked."""
        expr = (f"(() => {{ const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === {json.dumps(label)} "
                "&& !x.disabled); if (b) b.click(); return !!b })()")
        return bool(wait_for(lambda: self.js(expr), seconds))

    def read(self, testid):
        return self.js(f"(document.querySelector('[data-testid={testid}]') || {{}}).textContent || ''") or ""

    def type(self, selector, words):
        self.js(f"document.querySelector({json.dumps(selector)}).focus()")
        self.pg.call("Input.insertText", {"text": words})
        time.sleep(0.5)

    def shot(self, name):
        with open(f"{WORK}/{name}-{self.name}.png", "wb") as f:
            f.write(base64.b64decode(self.pg.call("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": True})["data"]))

    def ask(self, question):
        """The question typed into the panel; what the panel shows under it once the turn is over."""
        self.go(PANEL)
        field = "document.querySelector('textarea, [contenteditable=true]')"
        if not wait_for(lambda: self.js(f"!!{field}"), 30):
            return "[no input in the panel] " + self.text()[:300]
        self.type("textarea, [contenteditable=true]", question)
        for kind in ("keyDown", "keyUp"):
            self.pg.call("Input.dispatchKeyEvent", {"type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13,
                                                    **({"text": "\r"} if kind == "keyDown" else {})})
        time.sleep(3)
        wait_for(lambda: self.js(f"!/running agent/.test(({field} || {{}}).placeholder || 'running agent')"), 300)
        return " ".join(self.text().partition(question)[2].split())[:600]

    def bookmark(self, title):
        self.js(f"new Promise(r => chrome.bookmarks.create({{parentId: '1', title: {json.dumps(title)}, "
                f"url: 'https://example.com/' + {json.dumps(title)}}}, r))")

    def has_bookmark(self, title):
        return self.js(f"new Promise(r => chrome.bookmarks.search({{title: {json.dumps(title)}}}, x => r(x.length > 0)))")

    def group(self, title):
        """A tab group with one page in it, as a person has open."""
        self.js(f"""(async () => {{
            const tab = await chrome.tabs.create({{url: 'about:blank#' + {json.dumps(title)}, active: false}});
            const groupId = await chrome.tabs.group({{tabIds: tab.id}});
            await chrome.tabGroups.update(groupId, {{title: {json.dumps(title)}}}) }})()""")

    def group_own_tab(self, title):
        self.js(f"""(async () => {{
            const groupId = await chrome.tabs.group({{tabIds: (await chrome.tabs.getCurrent()).id}});
            await chrome.tabGroups.update(groupId, {{title: {json.dumps(title)}}}) }})()""")

    def has_group(self, title):
        return self.js(f"chrome.tabGroups.query({{title: {json.dumps(title)}}}).then(async g => "
                       "g.length > 0 && (await chrome.tabs.query({groupId: g[0].id})).length > 0)")

    def sync(self):
        return self.js("new Promise(r => chrome.sumo.getSyncStatus(r))") or {}

    def import_prompt(self):
        self.go("chrome://newtab", 6)
        return "Import your data" in self.text()

    # --- set up, as the settings pages' own requests do ---
    def server(self, method, path, body=None):
        return self.js(f"""(async () => {{
            const g = n => new Promise(r => chrome.sumo.getPref(n, p => r(p ? p.value : null)));
            const res = await fetch('http://127.0.0.1:' + await g('sumo.server.server_port') + {json.dumps(path)}, {{
              method: {json.dumps(method)}, headers: {{'Content-Type': 'application/json',
              {json.dumps(sumo_cdp.LAUNCH_KEY_HEADER)}: await g('sumo.server.launch_key')}},
              body: {json.dumps(json.dumps(body)) if body is not None else 'undefined'}}});
            return [res.status, await res.json().catch(() => null)] }})()""") or [0, None]

    def use(self, pid, row):
        self.go(PROVIDERS)
        saved = wait_for(lambda: self.server("PUT", f"/providers/{pid}", row)[0] == 200, 30, 2)
        return saved and self.server("PUT", "/providers/default", {"providerId": pid})[0] == 200

    def link_on(self):
        """The switch, once the page has it. An older version updates its assistant right after the start, which closes the page."""
        def switched():
            state = self.js("(b => { const was = b && b.ariaChecked; if (was === 'false') b.click(); return was || '' })"
                            "(document.getElementById('sumo-link-enabled'))")
            if not state:
                self.go(SETTINGS)
            return state == "true"
        self.go(SETTINGS)
        wait_for(switched, 60, 2)
        return wait_for(lambda: self.read("sumo-link-status").startswith(("Ready", "Reachable")), 180, 2)


def linux_port(preferred):
    for p in range(preferred, preferred + 30):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                pass
    return preferred


def link(host, other, stage, button="Code for a computer"):
    host.go(SETTINGS)
    host.click("Pair device")
    host.click(button, 60)
    code = wait_for(lambda: host.read("sumo-link-code"), 60)
    if not check(f"{stage} the host shows a code", code):
        return False
    host.shot(stage + "-code")
    other.go(SETTINGS)
    other.click("Enter code")
    other.type("[data-testid=sumo-link-enter-code]", code.lower())
    start = time.time()
    # Pressed again while the button is there: the host's code takes a moment to be reachable.
    linked = wait_for(lambda: other.read("sumo-link-linked") or (other.click("Link", 0) and False), 480, 3)
    return check(f"{stage} the other computer links with it", linked, f"{time.time() - start:.0f} s")


def answers(other, stage, words):
    question = f"Say hello. ({stage})"
    said = other.ask(question)
    if words:
        return check(f"{stage} the linked computer's assistant answers with it", words in said, said)
    bad = ("error", "failed", "not responding", "[no input")
    return check(f"{stage} the linked computer's assistant answers with it", len(said) > 3 and not any(b in said.lower() for b in bad), said)


def says_connected(other, stage, model):
    other.go(PROVIDERS)
    row = wait_for(lambda: f"Connected · {model}" in other.text(), 60, 2)
    other.shot(stage + "-providers")
    return check(f"{stage} its provider list says connected, with the host's model", row, "" if row else other.text()[:300])


def arrives(where, title, seconds=60):
    start = time.time()
    return f"{time.time() - start:.0f} s" if wait_for(lambda: where.has_bookmark(title), seconds) else None


def approve(host, other, stage):
    """Asked on the linked computer with one click, approved on the host with one."""
    other.go(SETTINGS)
    other.click("Sync with the other computer")
    check(f"{stage} it says what to do", wait_for(lambda: ASK in other.read("sumo-sync-status"), 20), other.read("sumo-sync-status"))
    host.go(SETTINGS)
    asked = wait_for(lambda: "asks to sync" in host.text(), 60)
    check(f"{stage} the host shows the ask on that device", asked)
    host.shot(stage + "-asked")
    other.shot(stage + "-asked")
    before = f"before-{stage}-{TAG}"
    host.bookmark(before)
    time.sleep(25)
    check(f"{stage} asked, not approved: nothing syncs", not other.has_bookmark(before))
    check(f"{stage} one click approves", host.click("Approve sync"))
    on = wait_for(lambda: other.read("sumo-sync-status").startswith("Syncing with"), 240, 2)
    check(f"{stage} the linked computer syncs", on, other.read("sumo-sync-status") or "the page is now " + other.js("location.href"))
    check(f"{stage} what the host had arrives", arrives(other, before), arrives(other, before, 1))
    for a, b, way in ((host, other, "host to computer"), (other, host, "computer to host")):
        title = f"{way.replace(' ', '-')}-{stage}-{TAG}"
        a.bookmark(title)
        took = arrives(b, title)
        check(f"{stage} a bookmark syncs, {way}", took, took)


def password(a, b):
    for pc in (a, b):
        pc.go("chrome://password-manager/passwords")
    a.js(f"chrome.passwordsPrivate.addPassword({{url: 'https://login-{TAG}.example.com', username: 'u-{TAG}', password: 'Pw-{TAG}', "
         "note: '', useAccountStore: false}).then(() => true)")
    return wait_for(lambda: b.js(f"chrome.passwordsPrivate.getSavedPasswordList().then(l => l.some(x => x.username === 'u-{TAG}'))"), 60)


def run(a, local):
    pcs = {"windows": Computer("windows", a.windows), "linux": Computer("linux", a.linux)}
    host = pcs[a.host]
    other = pcs["linux" if a.host == "windows" else "windows"]
    base = f"http://127.0.0.1:{local}"
    try:
        for pc in (host, other):
            pc.start()
        check("0 without sync the import prompt shows", other.import_prompt())
        for pc in (host, other):
            check(f"0 {pc.name}: SumoLink is on", pc.link_on(), pc.read("sumo-link-status"))
        host.bookmark(f"host-{TAG}")
        other.bookmark(f"own-{TAG}")

        if not link(host, other, "1"):
            return
        note = wait_for(lambda: "no assistant set up" in other.read("sumo-link-linked"), 60)
        check("1 the linked computer says the host has no assistant", note, other.read("sumo-link-linked"))
        other.shot("1-linked")
        host.go(SETTINGS)
        check("1 the host says it too", wait_for(lambda: host.read("sumo-link-no-assistant"), 30))
        rows = other.server("GET", "/providers")[1] or {}
        chosen = (other.server("GET", "/providers/default")[1] or {}).get("provider") or {}
        check("1 SumoLink is in its providers, and the default", chosen.get("type") == "sumo-link", [r.get("type") for r in rows.get("providers", [])])

        url, model = a.local or (base + "/v1", "stand-in-local")
        check("2 the host gets a local model", host.use("local", {
            "type": "llama-cpp", "name": "Local", "modelId": model, "baseUrl": url, "contextWindow": 32000, "supportsImages": False}))
        says_connected(other, "2", "" if a.local else model)
        answers(other, "2", None if a.local else Model.LOCAL)
        check("3 the host changes to a cloud model", host.use("cloud", {
            "type": "anthropic", "name": "Cloud", "modelId": "stand-in-cloud", "baseUrl": base + "/v1", "apiKey": "none",
            "contextWindow": 200000, "supportsImages": True}))
        answers(other, "3", Model.CLOUD)
        says_connected(other, "3", "stand-in-cloud")

        for pc in (host, other):
            pc.go(SETTINGS)
        mine, theirs = other.sync(), host.sync()
        check("4 each computer has its own sync, not the other's", mine.get("chainId") != theirs.get("chainId"))
        check("4 no device, no bookmark of one is on the other", not other.has_bookmark(f"host-{TAG}") and not host.has_bookmark(f"own-{TAG}")
              and len(mine.get("devices", [])) <= 1 and len(theirs.get("devices", [])) <= 1,
              f"{len(mine.get('devices', []))} and {len(theirs.get('devices', []))} devices")

        other.group(f"group-{TAG}")
        approve(host, other, "5")
        check("5 its open tabs and tab groups stay open", other.has_group(f"group-{TAG}") and not other.closed, f"{other.closed} closed")
        check("5 what each had before is on both", wait_for(lambda: other.has_bookmark(f"host-{TAG}") and host.has_bookmark(f"own-{TAG}"), 60))
        other.shot("5-synced")
        host.shot("5-synced")
        check("5 a password syncs", password(host, other))
        check("5 no import prompt on either", not other.import_prompt() and not host.import_prompt())

        for pc in (host, other):
            check(f"6 {pc.name} closes, and its helper with it", pc.stop())
        for pc in (host, other):
            pc.start()
        up = wait_for(lambda: "can use its assistant" in other.read("sumo-link-linked"), 300, 2)
        check("6 after a restart it is linked and connected by itself", up, other.read("sumo-link-linked"))
        answers(other, "6", Model.CLOUD)
        other.go(SETTINGS)
        host.go(SETTINGS)
        title = f"after-restart-{TAG}"
        host.bookmark(title)
        took = arrives(other, title, 180)
        check("6 sync goes on", took, took)
        check("6 no import prompt", not other.import_prompt())

        other.go(SETTINGS)
        host.go(SETTINGS)
        # A page that can't be synced, in a group that is: it stays when sync comes back.
        other.group_own_tab(f"settings-{TAG}")
        time.sleep(20)
        check("7 the host turns that computer's sync off", host.click("Turn off sync"))
        off = wait_for(lambda: "Not synced with the other computer" in other.read("sumo-sync-status"), 180, 2)
        check("7 the linked computer says so", off, other.read("sumo-sync-status"))
        title = f"after-off-{TAG}"
        host.bookmark(title)
        other.bookmark("own-" + title)
        time.sleep(40)
        check("7 nothing more syncs, either way", not other.has_bookmark(title) and not host.has_bookmark("own-" + title))
        kept = all(pc.has_bookmark(t) for pc in (host, other) for t in (f"host-{TAG}", f"own-{TAG}", f"after-restart-{TAG}"))
        check("7 each keeps what it has", kept)
        closed = host.closed + other.closed
        for pc in (host, other):
            pc.group(f"group-7-{TAG}")
        other.shot("7-off")
        approve(host, other, "7b")
        check("7b open tabs and tab groups stay open on both", all(pc.has_group(f"group-7-{TAG}") for pc in (host, other))
              and host.closed + other.closed == closed)

        other.go(SETTINGS)
        check("8 Unlink", other.click("Unlink"))
        check("8 it is not linked", wait_for(lambda: other.read("sumo-link-status") and not other.read("sumo-link-linked"), 60))
        left = wait_for(lambda: all(r["type"] != "sumo-link" for r in other.server("GET", "/providers")[1]["providers"]), 90, 2)
        check("8 SumoLink left its providers", left)
        check("8 both keep their bookmarks", all(pc.has_bookmark(t) for pc in (host, other) for t in (f"host-{TAG}", f"own-{TAG}")))
    finally:
        for pc in (other, host):
            pc.stop()


def update(a, local):
    """Linked by the older version, whose link synced by itself; then both open with the new one, the host last."""
    old = {"windows": a.old_windows, "linux": a.old_linux}
    pcs = {n: Computer(n, old[n]) for n in old}
    host = pcs[a.host]
    other = pcs["linux" if a.host == "windows" else "windows"]
    new = {"windows": a.windows, "linux": a.linux}
    try:
        for pc in (host, other):
            pc.start()
            check(f"u0 {pc.name}: SumoLink is on, in the older version", pc.link_on())
        host.bookmark(f"host-{TAG}")
        other.bookmark(f"own-{TAG}")
        if not link(host, other, "u1", "Show code"):
            return
        other.go(SETTINGS)
        synced = wait_for(lambda: other.has_bookmark(f"host-{TAG}") and host.has_bookmark(f"own-{TAG}"), 300, 2)
        check("u1 the older version syncs by itself (the fault)", synced)
        chain = host.sync().get("chainId")
        for pc in (other, host):
            check(f"u2 {pc.name} closes", pc.stop())
        for pc in (other, host):
            pc.start(new[pc.name])
        for pc in (other, host):
            pc.go(SETTINGS)
            pc.group(f"group-{TAG}")
        gone = wait_for(lambda: other.sync().get("chainId") != chain, 300, 2)
        check("u2 the linked computer leaves the host's sync by itself", gone, other.read("sumo-sync-status"))
        ok = wait_for(lambda: "Linked" in other.read("sumo-link-linked"), 120)
        check("u2 it is still linked", ok, other.read("sumo-link-linked"))
        title = f"after-update-{TAG}"
        host.bookmark(title)
        other.bookmark("own-" + title)
        time.sleep(40)
        check("u2 nothing more syncs, either way", not other.has_bookmark(title) and not host.has_bookmark("own-" + title))
        check("u2 the host kept its sync and everything it had", host.sync().get("chainId") == chain and host.has_bookmark(f"host-{TAG}")
              and host.has_bookmark(f"own-{TAG}"))
        check("u2 the linked computer kept its copies", other.has_bookmark(f"host-{TAG}") and other.has_bookmark(f"own-{TAG}"))
        check("u2 open tab groups stay open on both", all(pc.has_group(f"group-{TAG}") for pc in (host, other)))
        host.shot("u2")
        other.shot("u2")
        check("u3 the host gets a model", host.use("local", {
            "type": "llama-cpp", "name": "Local", "modelId": "stand-in-local", "baseUrl": f"http://127.0.0.1:{local}/v1",
            "contextWindow": 32000, "supportsImages": False}))
        says_connected(other, "u3", "stand-in-local")
        answers(other, "u3", Model.LOCAL)
        approve(host, other, "u4")
    finally:
        for pc in (other, host):
            pc.stop()


def main():
    global WORK, PORT
    p = argparse.ArgumentParser()
    p.add_argument("--windows", required=True)
    p.add_argument("--linux", required=True)
    p.add_argument("--host", choices=("windows", "linux"), default="windows")
    p.add_argument("--local", nargs=2, metavar=("URL", "MODEL"))
    p.add_argument("--old-windows")
    p.add_argument("--old-linux")
    p.add_argument("--lane", type=int, default=0, help="a number per run, for runs at the same time")
    a = p.parse_args()
    WORK += f"-{a.lane}"
    PORT += 80 * a.lane
    shutil.rmtree(WORK, ignore_errors=True)
    os.makedirs(WORK)
    models = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Model)
    threading.Thread(target=models.serve_forever, daemon=True).start()
    (update if a.old_windows and a.old_linux else run)(a, models.server_address[1])
    print("RESULT: " + ("all passed" if not failures else f"{len(failures)} FAILED: " + "; ".join(failures)))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
