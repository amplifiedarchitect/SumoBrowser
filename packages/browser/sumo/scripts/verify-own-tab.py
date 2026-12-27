#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-own-tab.py: a run works in its own tab and never takes the browser over. The test build,
headed on an invisible desktop, with the scripted model of verify-run-tabs.py and its own profile.

  away      the person opens another tab mid-run. The run finishes in its own tab: "active" names the run's
            page, its clicks, typing and screenshot land there, its timers and frames run at full speed, its
            next page opens behind. The person's tab stays in front and is never touched. Afterwards the
            panel list, which History opens a chat's tab from, names the run's tabs.
  history   (--history, the build's agent only) a chat clicked in the side panel's History, from another tab, brings up the
            run's tab, during the run and after it; the run keeps its tabs and goes on in them
  restart   (--restart, the build's agent only) Sumo is closed and started again with its tabs; the chat clicked in
            History brings up the tab it worked in, and the panel beside that tab shows the chat
  watching  the person stays on the run's tab: a page the run opens in front comes to the front

--repo-server tests packages/agent's own source (bun, a scratch home) against the build's browser, with no
agent build. Prints PASS/FAIL lines; exits 1 on any FAIL. About a minute. Stops only what it started.
"""
import argparse
import contextlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sumo_cdp  # noqa: E402

spec = importlib.util.spec_from_file_location("runtabs", os.path.join(HERE, "verify-run-tabs.py"))
rt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rt)
ROOT = sumo_cdp.SUMO + "/build/test-profiles/own-tab"
rt.vcw.PROFILE = ROOT + "/profile"
rt.vcw.LOG = sumo_cdp.LOGS + "/own-tab-test.log"
AGENT = os.path.abspath(os.path.join(HERE, "../../../agent"))
check = rt.check

PAGE = """<!doctype html><meta charset=utf-8><title>NAME</title><body style="margin:0;height:100vh">
<h1>NAME</h1><button id=go onclick="s.clicks++">Go</button> <input id=text aria-label="Text" onkeydown="s.keys++">
<script>const s = {clicks: 0, keys: 0, ticks: 0, frames: 0}
setInterval(() => s.ticks++, 100)
const frame = () => { s.frames++; requestAnimationFrame(frame) }; frame()</script>"""
STATE = "JSON.stringify({...s, typed: text.value, visible: document.visibilityState})"


def page_state(port, name, clear=False):
    """What the page counted, read beside the run (no focus, no input)."""
    for t in sumo_cdp.targets(port):
        if t.get("type") == "page" and t.get("url", "").endswith(f"/{name}.html"):
            pg = sumo_cdp.Cdp(t["webSocketDebuggerUrl"])
            try:
                return json.loads(sumo_cdp.evaluate(pg, STATE))
            finally:
                pg.close()
    return {}


def speed(port, name, seconds=2):
    before, start = page_state(port, name), time.monotonic()
    time.sleep(seconds)
    after, took = page_state(port, name), time.monotonic() - start
    return {k: round((after.get(k, 0) - before.get(k, 0)) / took, 1) for k in ("ticks", "frames")}


def front_tab(b):
    return sorted(i for i, t in rt.tabs(b).items() if t.get("isActive"))


class Front(threading.Thread):
    """Which tabs were in front, asked four times a second on a connection of its own."""

    def __init__(self, port):
        super().__init__(daemon=True)
        self.b, self.seen, self.on = sumo_cdp.browser(port), [], True

    def run(self):
        while self.on:
            self.seen.append(tuple(front_tab(self.b)))
            time.sleep(0.25)
        self.b.close()


def panels():
    """The panel list as the extension gets it: its first event."""
    req = urllib.request.Request(rt.SERVER["url"] + "/chat/panels", headers={
        "Origin": rt.SUMO_APP_ORIGIN, sumo_cdp.LAUNCH_KEY_HEADER: rt.SERVER["key"]})
    with urllib.request.urlopen(req, timeout=10) as r:
        for line in r:
            if line.startswith(b"data: "):
                return json.loads(line[6:])
    return {}


def ref_of(snapshot, role):
    found = re.search(rf"- {role}\b[^\n]*\[ref=(e\d+)\]", snapshot)
    return found[1] if found else "none"


def page_in(text):
    found = re.search(r"\bpage (\d+)|\[?\b(\d+)\]?", text)
    return int(found[1] or found[2]) if found else -1


def away(b, port, replay, model_base, base):
    home = f"{base}/home.html"
    start = rt.new_tab(b, home)
    time.sleep(1)
    conversation, done = rt.start_chat(replay, model_base, "away", start, home)
    if not replay.wait("away", 1):
        check("away: the run reached its second step", False)
        return
    person = rt.new_tab(b, f"{base}/person.html")
    time.sleep(1)
    front = front_tab(b)
    check("away: the person's tab is in front", person in front and start not in front, f"front {front}")
    watch = Front(port)
    watch.start()
    hidden = speed(port, "work")
    check("away: the run's page keeps its speed behind another tab", hidden["ticks"] >= 8 and hidden["frames"] >= 20,
          f"{hidden} a second")
    replay.go("away", 1)

    if not replay.wait("away", 7):
        check("away: the run reached its last step", False, str(replay.results["away"])[-600:])
        return
    results = replay.results["away"]
    check("away: the run's active page is its own", "work.html" in results[1] and "person" not in results[1],
          results[1][:200])
    work = page_state(port, "work")
    check("away: its click and typing landed in its own page", work.get("clicks") == 1
          and work.get("typed") == "typed behind", str(work))
    check("away: it got a screenshot", "error" not in results[5].lower()[:80], results[5][:120])
    second = rt.opened_by_url(b, "/second.html", {start, person})
    check("away: its next page opened behind, in its group", len(second) == 1 and second[0] not in front_tab(b)
          and second[0] in rt.group_of(b, start)[1], f"tabs {second}, group {rt.group_of(b, start)}")
    replay.go("away", 7)
    done.wait(30)
    watch.on = False
    watch.join(5)
    moved = sorted(set(watch.seen) - {tuple(front)})
    check("away: nothing else ever came to the front", not moved and len(watch.seen) > 10,
          f"{len(watch.seen)} looks, others in front {moved}")
    theirs = page_state(port, "person")
    check("away: the person's page was never touched", theirs.get("clicks") == 0 and theirs.get("keys") == 0
          and theirs.get("typed") == "", str(theirs))
    # The status route no longer knows the run a moment after its end.
    check("away: the run ended", done.is_set(), str(rt.run_state(conversation)))
    after = rt.eventually(lambda: page_state(port, "work").get("visible") == "hidden", 5)
    check("away: after the run its page is an ordinary hidden page", after, str(page_state(port, "work")))
    listed = panels().get("assignments", [])
    mine = sorted(a["tabId"] for a in listed if a.get("conversationId") == conversation)
    check("away: History has the run's tabs and not the person's", start in mine and person not in mine,
          f"chat's tabs {mine}, start {start}, person {person}")


def watching(b, port, replay, model_base, base):
    home = f"{base}/home.html"
    start = rt.new_tab(b, home)
    time.sleep(1)
    _, done = rt.start_chat(replay, model_base, "watching", start, home)
    if not replay.wait("watching", 2):
        check("watching: the run reached its last step", False)
        return
    shown = rt.eventually(lambda: rt.opened_by_url(b, "/third.html", {start}), 5) or []
    check("watching: the page it opens in front is in front", bool(shown) and shown[0] in front_tab(b),
          f"tab {shown}, front {front_tab(b)}")
    replay.go("watching", 2)
    done.wait(30)


def in_page(target, expr):
    """Runs `expr` in a target as the user's own click would."""
    c = sumo_cdp.Cdp(target["webSocketDebuggerUrl"])
    try:
        return c.call("Runtime.evaluate", {"expression": expr, "userGesture": True, "awaitPromise": True,
                                           "returnByValue": True}).get("result", {}).get("value")
    finally:
        c.close()


def open_panel(port, tab):
    """The side panel, opened in `tab` as the Assistant button opens it."""
    def panels_open():
        return {t["id"]: t for t in sumo_cdp.targets(port) if "/sidepanel.html" in t.get("url", "")}

    known = set(panels_open())
    worker = next(t for t in sumo_cdp.targets(port) if t.get("type") == "service_worker"
                  and t["url"].startswith(rt.SUMO_APP_ORIGIN))
    print("INFO panel:", in_page(worker, f"chrome.sidePanel.setOptions({{tabId: {tab}, path: 'sidepanel.html?tabId={tab}', enabled: true}})"
          f".then(() => chrome.sidePanel.sumoToggle({{tabId: {tab}, open: true}})).then(r => JSON.stringify(r), String)"))
    return rt.eventually(lambda: next((t for i, t in panels_open().items() if i not in known), None), 10)


def click_in_history(panel, conversation):
    """The panel's History, and a click on the chat."""
    row = f"document.querySelector('a[href*=\"conversationId={conversation}\"]')"
    in_page(panel, "location.hash = '#/history'")
    if not rt.eventually(lambda: in_page(panel, f"!!{row}"), 8):
        return "the chat is not in History: " + str(in_page(panel, "document.body.innerText.slice(0, 200)"))
    in_page(panel, f"{row}.click()")
    time.sleep(2)
    return "clicked"


def history(b, port, replay, model_base, base):
    home = f"{base}/home.html"
    start = rt.new_tab(b, home)
    time.sleep(1)
    conversation, done = rt.start_chat(replay, model_base, "history", start, home)
    if not replay.wait("history", 2):
        check("history: the run reached its third step", False)
        return
    group, before = rt.group_of(b, start)
    person = rt.new_tab(b, f"{base}/person.html")
    time.sleep(1)
    panel = open_panel(port, person)
    if not panel:
        check("history: the side panel opens in the person's tab", False)
        return
    time.sleep(2)
    said = click_in_history(panel, conversation)
    front = front_tab(b)
    check("history: during the run, its tab comes up", bool(front) and front[0] in before, f"{said}; front {front}, run {before}")
    check("history: the run's group keeps its tabs, and the person's stays out", rt.group_of(b, start) == (group, before),
          f"{before} -> {rt.group_of(b, start)}")
    replay.go("history", 2)
    check("history: the run goes on in its first tab", replay.wait("history", 4, 30)
          and "no longer drives" not in " ".join(replay.results["history"]), str(replay.results["history"][2:])[:200])
    replay.go("history", 4)
    done.wait(30)
    b.call("Browser.activateTab", {"tabId": person})
    time.sleep(1)
    said = click_in_history(panel, conversation)
    front = front_tab(b)
    check("history: after the run, its tab comes up", bool(front) and front[0] in before, f"{said}; front {front}")


def repo_server(port):
    """packages/agent's server from source, on this browser: a scratch home, so no file of the user's is read or
    written, and no launch key (a development server answers this machine)."""
    home = ROOT + "/home"
    os.makedirs(home)
    with rt.socketserver.TCPServer(("127.0.0.1", 0), None) as probe:
        own = probe.server_address[1]
    with open(ROOT + "/server.json", "w") as f:
        json.dump({"ports": {"server": own, "cdp": port}, "directories": {
            "resources": ROOT + "/resources", "execution": ROOT + "/out"}}, f)
    env = {k: v for k, v in os.environ.items() if not k.startswith("SUMO_") and k != "WSLENV"}
    env.update(HOME=home, SUMO_DIR=home + "/sumo", NODE_ENV="development")
    log = open(ROOT + "/server.log", "w")
    proc = subprocess.Popen([shutil.which("bun"), "src/index.ts", "--config", ROOT + "/server.json"],
                            cwd=AGENT + "/apps/server", env=env, stdout=log, stderr=log, stdin=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{own}"
    for _ in range(60):
        try:
            with urllib.request.urlopen(url + "/health", timeout=3) as r:
                if b'"status"' in r.read():
                    return proc, url
        except Exception:
            time.sleep(0.5)
        if proc.poll() is not None:
            break
    proc.kill()
    raise RuntimeError(f"the repo's server did not start: {ROOT}/server.log")


def after_restart(b, port, replay, model_base, base):
    """Sumo closed and started again gives every tab a new number. Returns the new port and browser."""
    home = f"{base}/home.html"
    rt.close_restore_box()
    start = rt.new_tab(b, home)
    time.sleep(1)
    conversation, done = rt.start_chat(replay, model_base, "restart", start, home)
    done.wait(60)
    _, before = rt.group_of(b, start)
    check("restart: the run worked in two tabs", len(before or []) == 2, f"run {before}")
    time.sleep(4)  # Chromium writes the session every 2.5 s
    port, b = rt.start_again(b, None)
    work = rt.eventually(lambda: next((t for t, info in rt.tabs(b).items() if "/work.html" in info.get("url", "")), None), 15)
    group, now = rt.group_of(b, work) if work else (None, None)
    check("restart: Sumo brought the chat's tabs back in their group", group is not None and len(now or []) == 2,
          f"{before} -> {now}")
    time.sleep(11)  # Sumo's automation tab limit (5 every 10 s)
    person = rt.new_tab(b, f"{base}/person.html")
    time.sleep(1)
    panel = open_panel(port, person)
    if not panel:
        check("restart: the side panel opens in the person's tab", False)
        return port, b
    time.sleep(2)
    known = {t["id"] for t in sumo_cdp.targets(port) if "/sidepanel.html" in t.get("url", "")}
    said = click_in_history(panel, conversation)
    front = front_tab(b)
    check("restart: the chat in History brings up its tab", bool(front) and front[0] in (now or []),
          f"{said}; front {front}, group {now}")

    def thread():
        for t in sumo_cdp.targets(port):
            if "/sidepanel.html" in t.get("url", "") and t["id"] not in known:
                text = str(in_page(t, "document.body.innerText"))
                if "Work on this page" in text:
                    return text
        return None

    shown = rt.eventually(thread, 12)
    check("restart: the panel beside that tab shows the chat", bool(shown), str(shown)[:200])
    return port, b


@contextlib.contextmanager
def part(b, keep, name):
    """One part of the test: a fault is its failure, and its tabs are closed before the next part."""
    try:
        yield
    except Exception as e:
        check(f"{name}: ran to its end", False, repr(e)[:300])
    finally:
        rt.close_case_tabs(b, keep)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo-server", action="store_true", help="test packages/agent's source, not the build's agent")
    ap.add_argument("--history", action="store_true", help="only the side panel's History; needs the build's own agent")
    ap.add_argument("--restart", action="store_true", help="only History after Sumo starts again; needs the build's own agent")
    args = ap.parse_args()
    repo = args.repo_server
    if repo and (args.history or args.restart):
        ap.error("the side panel talks to the build's own agent, not to --repo-server")
    shutil.rmtree(ROOT, ignore_errors=True)  # this test's own folder
    os.makedirs(ROOT + "/pages")
    os.makedirs(ROOT + "/state")
    for name in ["home", "work", "person", "second", "third"]:
        with open(f"{ROOT}/pages/{name}.html", "w") as f:
            f.write(PAGE.replace("NAME", name))
    pages_srv, pages_port = sumo_cdp.serve(ROOT + "/pages")
    base = f"http://127.0.0.1:{pages_port}"
    replay = rt.Replay()
    model_srv, model_base = replay.serve()
    for srv in (pages_srv, model_srv):
        srv.handle_error = lambda *_: None  # a closing browser drops its connections

    def new(name, front):
        return "tabs", {"action": "new", "url": f"{base}/{name}.html", "background": not front}

    def act(kind, role, **more):
        return lambda r: ("act", {"page": page_in(r[1]), "kind": kind, "ref": ref_of(r[2], role), **more})

    replay.add("away", [
        (new("work", False), False),
        (("tabs", {"action": "active"}), True),
        (lambda r: ("snapshot", {"page": page_in(r[1])}), False),
        (act("click", "button"), False),
        (act("fill", "textbox", value="typed behind"), False),
        (lambda r: ("screenshot", {"page": page_in(r[1])}), False),
        (new("second", True), False),
        (None, True),
    ])
    replay.add("history", [
        (new("work", False), False),
        (new("second", False), False),
        (("tabs", {"action": "list"}), True),
        (lambda r: ("snapshot", {"page": page_in(r[0].split(" in page")[-1])}), False),
        (None, True),
    ])
    replay.add("restart", [(new("work", False), False), (new("second", False), False), (None, False)])
    replay.add("watching", [(new("work", False), False), (new("third", True), False), (None, True)])

    os.environ["SUMO_DIR"] = sumo_cdp.win_path(ROOT + "/state")
    os.makedirs(rt.vcw.PROFILE)
    sumo_cdp.kill_test_chrome()
    port, b = rt.launch(None)
    server = None
    try:
        if repo:
            server, rt.SERVER["url"] = repo_server(port)
        else:  # the first run makes the profile; the assistant's server starts on an existing one
            time.sleep(20)
            rt.finish(b, None)
            port, b = rt.launch(None)
            rt.SERVER["key"] = sumo_cdp.launch_key(port)
            rt.SERVER["url"] = f"http://127.0.0.1:{rt.server_port(None)}"
        keep = set(rt.tabs(b))
        if args.history:
            with part(b, keep, "history"):
                history(b, port, replay, model_base, base)
        elif args.restart:
            port, b = after_restart(b, port, replay, model_base, base)
        else:
            with part(b, keep, "away"):
                away(b, port, replay, model_base, base)
            with part(b, keep, "watching"):
                watching(b, port, replay, model_base, base)
    finally:
        replay.release_all()
        if server:
            server.terminate()
            server.wait(10)
        rt.finish(b, None)
        pages_srv.shutdown()
        model_srv.shutdown()
    print(f"{'FAIL' if rt.FAILED else 'PASS'}: own tab ({len(rt.FAILED)} failed)", flush=True)
    return 1 if rt.FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
