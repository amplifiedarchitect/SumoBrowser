#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-run-tabs.py — an assistant run's tabs and its tab group, on the test
build's run copy, headed on an invisible Windows desktop (scripts/windows/hidden-desktop.ps1): nothing appears on
the user's screen. A scripted model (an OpenAI-compatible replay, no GPU) plays each run's steps through the real
agent server, MCP and browser; the test holds a run at a step to look at the tabs and groups there.

  single run   g  the start tab is in the run's group when the run starts, before its first step
               h  its first page open (tabs new) loads in the start tab: no new tab
               b  its second page opens as a new tab inside the group
               f  a tab that entered the group by hand leaves it; linked it joins, unlinked it leaves
               j  after the run, the conversation's own tabs are only the tab it opened
  two at once  c  two groups, each with its own start tab and its own new tab
               k  in two colors
               j  each conversation keeps only its own tab
  dragged      l  the group moved to another window (new id there): the run's next tab opens inside it, no
                  second group
               m  a tab dragged out of the group: the run's next step on it is refused, it is no longer the
                  conversation's, and it is not pulled back
  closing      e  closing the start tab mid-run asks first ("Keep tab" keeps it, the run goes on)
               d  closing the group mid-run asks first; "Keep group" keeps it all; Enter ("Stop task and
                  close") closes the tabs and the run ends stopped
  restarted    n  Sumo restarts and brings the run's group back: a tab attached to the conversation after that
                  joins it, one attached from another window moves there and joins too, and the group moved to
                  another window takes them all; no second group

Its own profile and agent state (SUMO_DIR): never the user's. --exe <sumo.exe> runs an installed Sumo (the
install is what gets tested) instead of the run copy, still with this test's own profile. Prints
PASS/FAIL lines; exits 1 on any FAIL. Stops only the browser it started (Browser.close, then its own PID).
"""
import argparse
import http.server
import importlib.util
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import threading
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sumo_cdp  # noqa: E402

spec = importlib.util.spec_from_file_location("vcw", os.path.join(HERE, "verify-close-warning.py"))
vcw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vcw)
vcw.PROFILE = sumo_cdp.SUMO + "/build/test-profiles/run-tabs"
vcw.LOG = sumo_cdp.LOGS + "/run-tabs-test.log"
STATE = sumo_cdp.SUMO + "/build/test-profiles/run-tabs-state"
PAGES = sumo_cdp.SUMO + "/build/test-profiles/run-tabs-pages"
SUMO_APP_ORIGIN = f"chrome-extension://{sumo_cdp.AGENT_EXTENSION_ID}"
GROUP_QUESTION = "Close the group and stop the task?"
TAB_QUESTION = "Close anyway?"
FAILED = []
# At most 5 tabs at once, the run's own included: each case closes its tabs (close_case_tabs).
MAX_TABS = 5
LAUNCHED = {"pid": None}


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}: {name}{(' (' + detail + ')') if detail else ''}", flush=True)
    if not ok:
        FAILED.append(name)


# --- the replay model: each case's steps; a held step waits for the test -------------------------------
class Replay:
    def __init__(self):
        self.cases = {}  # name -> [(call, an answer's words, or None for "Done."; hold)]
        self.reached = {}  # (case, step) -> Event: the run asked the model for this step
        self.release = {}  # (case, step) -> Event: the test lets the step go
        self.results = {}  # case -> [tool result texts]

    def add(self, name, steps):
        self.cases[name] = steps
        self.results[name] = []
        for i, (_, hold) in enumerate(steps):
            self.reached[(name, i)] = threading.Event()
            if hold:
                self.release[(name, i)] = threading.Event()

    def tag(self, name):
        return f"[case-id:{list(self.cases).index(name)}]"

    def wait(self, name, step, timeout=90):
        return self.reached[(name, step)].wait(timeout)

    def go(self, name, step):
        self.release[(name, step)].set()

    def serve(self):
        replay = self

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self._json({"object": "list", "data": [{"id": "replay", "object": "model"}]})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
                messages = body.get("messages", [])
                text = " ".join(m.get("content") if isinstance(m.get("content"), str) else json.dumps(m.get("content"))
                                for m in messages if m.get("role") == "user")
                tag = re.search(r"\[case-id:(\d+)\]", text)
                names = list(replay.cases)
                case = names[int(tag[1])] if tag and int(tag[1]) < len(names) else None
                tools = [m for m in messages if m.get("role") == "tool"]
                call = None
                if case is not None:
                    replay.results[case] = [t.get("content") if isinstance(t.get("content"), str)
                                            else json.dumps(t.get("content")) for t in tools]
                    steps = replay.cases[case]
                    step = len(tools)
                    if step < len(steps):
                        replay.reached[(case, step)].set()
                        planned, hold = steps[step]
                        if hold:
                            replay.release[(case, step)].wait(150)
                        # A step may be made from the earlier results (a page id the run opened).
                        call = planned(replay.results[case]) if callable(planned) else planned
                self._reply(call, body.get("stream", False))

            def _json(self, obj):
                data = json.dumps(obj).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _reply(self, call, stream):
                usage = {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}
                words = call if isinstance(call, str) else "Done."
                call = None if isinstance(call, str) else call
                if call:
                    name, args = call
                    tool_call = {"index": 0, "id": f"call_{time.time_ns()}", "type": "function",
                                 "function": {"name": name, "arguments": json.dumps(args)}}
                    delta, finish = {"role": "assistant", "content": None, "tool_calls": [tool_call]}, "tool_calls"
                else:
                    delta, finish = {"role": "assistant", "content": words}, "stop"
                if not stream:
                    msg = {"role": "assistant", "content": delta.get("content")}
                    if call:
                        msg["tool_calls"] = [{k: v for k, v in tool_call.items() if k != "index"}]
                    return self._json({"id": "r", "object": "chat.completion", "created": 1, "model": "replay",
                                       "choices": [{"index": 0, "message": msg, "finish_reason": finish}],
                                       "usage": usage})
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                for chunk in ({"choices": [{"index": 0, "delta": delta, "finish_reason": None}]},
                              {"choices": [{"index": 0, "delta": {}, "finish_reason": finish}], "usage": usage}):
                    chunk.update({"id": "r", "object": "chat.completion.chunk", "created": 1, "model": "replay"})
                    self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                self.wfile.write(b"data: [DONE]\n\n")

            def log_message(self, *a):
                pass

        srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), H)
        srv.daemon_threads = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return srv, f"http://127.0.0.1:{srv.server_address[1]}/v1"

    def release_all(self):
        for event in self.release.values():
            event.set()


# --- the agent server and the browser -------------------------------------------------------------------
SERVER = {"url": "", "key": ""}


def request(method, path, body=None, timeout=10):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(SERVER["url"] + path, data=data, method=method,
                                 headers={"Content-Type": "application/json", "Origin": SUMO_APP_ORIGIN,
                                          sumo_cdp.LAUNCH_KEY_HEADER: SERVER["key"]})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"null") if "json" in (r.headers.get("Content-Type") or "") else r.read()


def start_chat(replay, model_base, case, tab_id, url):
    conversation = f"00000000-0000-4000-8000-{time.time_ns() // 1000 % 10**12:012d}"
    body = {"conversationId": conversation, "message": f"Work on this page. {replay.tag(case)}", "mode": "agent",
            "consentMode": "auto", "target": {"type": "sumo"}, "provider": "openai-compatible", "model": "replay",
            "baseUrl": model_base, "apiKey": "local", "browserContext": {"activeTab": {"id": tab_id, "url": url}}}
    done = threading.Event()

    def read():
        try:
            request("POST", "/chat", body, timeout=400)
        except Exception as e:
            print(f"INFO {case}: chat stream: {e}", flush=True)
        done.set()

    threading.Thread(target=read, daemon=True).start()
    return conversation, done


def tabs(b):
    return {t["tabId"]: t for t in b.call("Browser.getTabs").get("tabs", [])}


def group_of(b, tab_id):
    for group in b.call("Browser.getTabGroups").get("groups", []):
        if tab_id in group.get("tabIds", []):
            return group["groupId"], sorted(group["tabIds"])
    return None, []


def group_tabs(b, group_id):
    for group in b.call("Browser.getTabGroups").get("groups", []):
        if group.get("groupId") == group_id:
            return sorted(group.get("tabIds", []))
    return None


def new_tab(b, url):
    if len(tabs(b)) >= MAX_TABS:
        raise RuntimeError(f"refused: {MAX_TABS} tabs are open already")
    return b.call("Browser.createTab", {"url": url, "background": False})["tab"]["tabId"]


def close_case_tabs(b, keep):
    """Closes every tab a case left open, one at a time, so the next starts with the window's own tabs."""
    for tab_id in sorted(set(tabs(b)) - keep):
        try:
            b.call("Browser.closeTab", {"tabId": tab_id})
        except Exception:
            pass
        time.sleep(0.3)


def opened_by_url(b, url_part, known):
    return [tab_id for tab_id, t in tabs(b).items() if url_part in t.get("url", "") and tab_id not in known]


def eventually(fn, timeout=8):
    end = time.time() + timeout
    value = fn()
    while not value and time.time() < end:
        time.sleep(0.3)
        value = fn()
    return value


def question(title, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        for hwnd, _, text in vcw.windows():
            if text == title:
                return hwnd
        time.sleep(0.4)
    return None


def run_state(conversation):
    try:
        state = request("GET", f"/chat/{conversation}/state")
        return state.get("status") if isinstance(state, dict) else None
    except Exception as e:
        return f"error {e}"


# --- the cases --------------------------------------------------------------------------------------------
def single_run(b, replay, model_base, base):
    home = f"{base}/home.html"
    start = new_tab(b, home)
    time.sleep(1.5)
    known = set(tabs(b))
    conversation, done = start_chat(replay, model_base, "single", start, home)
    if not replay.wait("single", 0):
        check("single: the run asked the model for its first step", False)
        return
    group, members = eventually(lambda: group_of(b, start)[0] and group_of(b, start), 6) or (None, [])
    check("g: the start tab is in the run's group when it starts, before any step", group is not None
          and members == [start], f"group {group} {members}")
    replay.go("single", 0)

    replay.wait("single", 1)
    url = tabs(b).get(start, {}).get("url", "")
    extra = sorted(set(tabs(b)) - known)
    check("h: the first page open loads in the start tab, no new tab", url.endswith("/a.html") and not extra,
          f"start tab at {url}, new tabs {extra}")
    said = (replay.results["single"] or [""])[-1]
    check("h: tabs new says it loaded in the tab the task was sent from",
          "the tab this task was sent from" in said, said[:160])
    check("a/i: the start tab is still in the run's group", group_of(b, start)[0] == group)
    hand = new_tab(b, f"{base}/hand.html")  # opened by hand from a run tab: Chrome puts it in the group
    b.call("Browser.addTabsToGroup", {"groupId": group, "tabIds": [hand]})
    replay.go("single", 1)

    replay.wait("single", 2)
    second = opened_by_url(b, "/b.html", known)
    members = group_tabs(b, group) or []
    check("b: the second page is a new tab inside the run's group", len(second) == 1 and second[0] in members,
          f"b.html tabs {second}, group {members}")
    check("f: a tab that entered the group by hand leaves it", hand not in members, f"group {members}")
    request("POST", f"/chat/{conversation}/linked-tabs", {"tabIds": [hand]})
    joined = eventually(lambda: hand in (group_tabs(b, group) or []))
    check("f: linked in the assistant window, it joins the group", joined, f"group {group_tabs(b, group)}")
    request("POST", f"/chat/{conversation}/linked-tabs", {"tabIds": []})
    left = eventually(lambda: hand not in (group_tabs(b, group) or []))
    check("f: unlinked, it leaves the group", left, f"group {group_tabs(b, group)}")
    replay.go("single", 2)
    done.wait(60)
    own = request("GET", f"/chat/{conversation}/run-tabs").get("tabIds")
    check("j: the conversation's own tabs are only the tab its run opened", own == second, f"{own} vs {second}")


def two_runs(b, replay, model_base, base):
    time.sleep(11)  # Sumo lets automation open 5 tabs every 10 s: start each case with a clear window
    x, y = new_tab(b, f"{base}/home.html?run=x"), new_tab(b, f"{base}/home.html?run=y")
    time.sleep(1.5)
    known = set(tabs(b))
    conv_x, done_x = start_chat(replay, model_base, "two-x", x, f"{base}/home.html?run=x")
    conv_y, done_y = start_chat(replay, model_base, "two-y", y, f"{base}/home.html?run=y")
    reached = replay.wait("two-x", 2) and replay.wait("two-y", 2)
    check("c: both runs reached their last step", reached)
    gx, mx = group_of(b, x)
    gy, my = group_of(b, y)
    nx, ny = opened_by_url(b, "/x2.html", known), opened_by_url(b, "/y2.html", known)
    check("c: two runs at once have two groups", gx is not None and gy is not None and gx != gy, f"{gx} {gy}")
    colors = {g["groupId"]: g.get("color") for g in b.call("Browser.getTabGroups").get("groups", [])}
    check("k: the two runs' groups have two colors", colors.get(gx) != colors.get(gy),
          f"{colors.get(gx)} / {colors.get(gy)}")
    check("c: each group holds its start tab and its own new tab", mx == sorted([x, *nx]) and my == sorted([y, *ny])
          and len(nx) == 1 and len(ny) == 1, f"x group {mx} (x {x}, new {nx}); y group {my} (y {y}, new {ny})")
    ux, uy = tabs(b)[x]["url"], tabs(b)[y]["url"]
    check("c: each run's first page loaded in its own start tab", ux.endswith("/x1.html") and uy.endswith("/y1.html"),
          f"{ux} {uy}")
    replay.go("two-x", 2)
    replay.go("two-y", 2)
    done_x.wait(60)
    done_y.wait(60)
    own_x = request("GET", f"/chat/{conv_x}/run-tabs").get("tabIds")
    own_y = request("GET", f"/chat/{conv_y}/run-tabs").get("tabIds")
    check("j: each conversation keeps only the tab its own run opened", own_x == nx and own_y == ny,
          f"x {own_x} vs {nx}; y {own_y} vs {ny}")


def dragged(b, replay, model_base, base):
    """l: the group moved to another window (CDP moveTabGroup re-makes it there under a new id, as a drag may);
    m: a tab dragged out of the group."""
    time.sleep(11)  # Sumo's automation tab limit (5 every 10 s)
    home = f"{base}/home.html?run=m"
    start = new_tab(b, home)
    time.sleep(1.5)
    known = set(tabs(b))
    conversation, done = start_chat(replay, model_base, "drag", start, home)
    replay.wait("drag", 2)
    group, _ = group_of(b, start)
    first = opened_by_url(b, "/m2.html", known)
    window = b.call("Browser.createWindow", {"url": "about:blank"})["window"]["windowId"]
    moved = b.call("Browser.moveTabGroup", {"groupId": group, "windowId": window})["group"]
    replay.go("drag", 2)

    replay.wait("drag", 3)
    third = opened_by_url(b, "/m3.html", known)
    now = b.call("Browser.getTabGroups").get("groups", [])
    holding = [g for g in now if start in g.get("tabIds", [])]
    check("l: after the group moved to another window, the run's next tab opens inside it there",
          len(holding) == 1 and holding[0].get("windowId") == window and len(third) == 1
          and third[0] in holding[0]["tabIds"] and all(t in holding[0]["tabIds"] for t in first),
          f"group {holding}, new tab {third}, window {window}")
    titled = [g for g in now if g.get("title") == moved.get("title")]
    check("l: no second group was made", len(titled) == 1, f"{len(titled)} groups titled {moved.get('title')!r}")
    b.call("Browser.removeTabsFromGroup", {"tabIds": first})  # the user drags the run's first new tab out
    replay.go("drag", 3)

    replay.wait("drag", 4)
    said = (replay.results["drag"] or [""])[-1]
    check("m: the run's next step on the dragged-out tab is refused", "no longer drives it" in said, said[:160])
    own = request("GET", f"/chat/{conversation}/run-tabs").get("tabIds", [])
    check("m: the dragged-out tab is no longer the conversation's", bool(first) and first[0] not in own,
          f"own {own}, dragged {first}")
    pulled = group_of(b, first[0])[0] if first else None
    check("m: it is not pulled back into the group", pulled is None, f"in group {pulled}")
    replay.go("drag", 4)
    done.wait(60)


def closing(b, replay, model_base, base):
    time.sleep(11)  # Sumo's automation tab limit (5 every 10 s)
    start = new_tab(b, f"{base}/home.html?run=d")
    time.sleep(1.5)
    known = set(tabs(b))
    conversation, done = start_chat(replay, model_base, "close", start, f"{base}/home.html?run=d")
    replay.wait("close", 2)
    group, members = group_of(b, start)
    second = opened_by_url(b, "/d2.html", known)
    check("closing: the run's group holds its start tab and new tab", members == sorted([start, *second]),
          f"{members}")

    b.call("Browser.closeTab", {"tabId": start})
    hwnd = question(TAB_QUESTION)
    check("e: closing the start tab mid-run asks first", hwnd is not None,
          f"windows {[w[2] for w in vcw.windows()]}")
    if hwnd:
        vcw.hd("-Action", "close", "-Hwnd", str(hwnd))  # the dialog's X = Keep tab
        time.sleep(2)
        check("e: Keep tab keeps it and the run goes on", start in tabs(b) and run_state(conversation) == "running",
              f"open {start in tabs(b)}, run {run_state(conversation)}")

    b.call("Browser.closeTabGroup", {"groupId": group})
    hwnd = question(GROUP_QUESTION)
    check("d: closing the run's group mid-run asks first", hwnd is not None,
          f"windows {[w[2] for w in vcw.windows()]}")
    if hwnd:
        vcw.hd("-Action", "close", "-Hwnd", str(hwnd))  # the dialog's X = Keep group
        time.sleep(2)
        check("d: Keep group keeps every tab and the run goes on",
              group_tabs(b, group) == members and run_state(conversation) == "running",
              f"group {group_tabs(b, group)}, run {run_state(conversation)}")

    b.call("Browser.closeTabGroup", {"groupId": group})
    hwnd = question(GROUP_QUESTION)
    if hwnd:
        vcw.hd("-Action", "type", "-Text", "", "-Enter", "-Hwnd", str(hwnd))  # Enter = Stop task and close
        gone = eventually(lambda: group_tabs(b, group) is None and start not in tabs(b), 10)
        stopped = done.wait(30)
        check("d: Stop task and close closes the group's tabs and stops the run", bool(gone) and stopped,
              f"group {group_tabs(b, group)}, run {run_state(conversation)}")
    else:
        check("d: the second close asks again", False)
    replay.go("close", 2)


def groups_titled(b, title):
    return [g for g in b.call("Browser.getTabGroups").get("groups", []) if g.get("title") == title]


def restore_box():
    """The "Restore pages?" box of a start after a crash, or None."""
    return next((w for w in vcw.windows() if w[2] == "Restore pages?"), None)


def close_restore_box():
    """Until the box is answered, Chromium saves nothing of this session."""
    box = restore_box()
    if box:
        vcw.hd("-Action", "close", "-Hwnd", str(box[0]))


def start_again(b, exe):
    """Ends Sumo and starts it again with its last tabs and groups. Returns the port and the browser."""
    finish(b, exe)
    port, b = launch(exe, restore=True)
    box = restore_box()  # an end by the test counts as a crash, so Sumo asks first
    if box:
        _, _, width, height = box[1]  # its Restore button is at the lower right
        vcw.hd("-Action", "click", "-Hwnd", str(box[0]), "-X", str(width - 66), "-Y", str(height - 48))
        time.sleep(3)
    SERVER["key"] = sumo_cdp.launch_key(port)
    SERVER["url"] = f"http://127.0.0.1:{server_port(exe)}"
    return port, b


def restarted(b, replay, model_base, base, exe):
    """n: a run's group comes back when Sumo starts again; a tab attached to the conversation after that joins
    it, from another window too, and goes with the group. Returns the relaunched browser."""
    close_restore_box()
    time.sleep(11)  # Sumo's automation tab limit (5 every 10 s)
    home = f"{base}/home.html?run=n"
    start = new_tab(b, home)
    time.sleep(1.5)
    conversation, done = start_chat(replay, model_base, "restart", start, home)
    done.wait(60)
    group, members = group_of(b, start)
    title = next((g.get("title") for g in b.call("Browser.getTabGroups").get("groups", [])
                  if g.get("groupId") == group), None)
    check("n: before the restart, the run's group holds its start tab", group is not None and start in members,
          f"group {group} {members}")
    time.sleep(4)  # Chromium writes the session every 2.5 s
    port, b = start_again(b, exe)
    restored = eventually(lambda: groups_titled(b, title), 15)
    # The run's page loaded in its start tab.
    start = next((t for t, info in tabs(b).items() if "/n1.html" in info.get("url", "")), None)
    check("n: after the restart, Sumo brought the group back with its start tab",
          len(restored) == 1 and start in restored[0]["tabIds"], f"{restored}, start tab {start}")
    if len(restored) != 1:
        return b
    group, window = restored[0]["groupId"], restored[0]["windowId"]
    time.sleep(11)  # Sumo's automation tab limit (5 every 10 s)
    attach = new_tab(b, f"{base}/n-attach.html")
    if len(tabs(b)) >= MAX_TABS - 1:
        raise RuntimeError(f"refused: a second window would pass {MAX_TABS} tabs")
    elsewhere = b.call("Browser.createWindow", {"url": f"{base}/n-other.html"})["window"]["windowId"]
    other = eventually(lambda: next((t for t, info in tabs(b).items() if info.get("windowId") == elsewhere), None))
    time.sleep(1)
    request("POST", f"/chat/{conversation}/linked-tabs", {"tabIds": [attach, other]})
    eventually(lambda: {attach, other} <= set(group_tabs(b, group) or []))
    now = group_tabs(b, group) or []
    check("n: a tab attached after the restart joins the conversation's group", attach in now, f"group {now}")
    check("n: a tab attached from another window moves to the group's window and joins it",
          other in now and tabs(b).get(other, {}).get("windowId") == window,
          f"group {now}, tab window {tabs(b).get(other, {}).get('windowId')} vs {window}")
    if len(tabs(b)) >= MAX_TABS:
        raise RuntimeError(f"refused: a window for the move would pass {MAX_TABS} tabs")
    target = b.call("Browser.createWindow", {"url": "about:blank"})["window"]["windowId"]
    b.call("Browser.moveTabGroup", {"groupId": group, "windowId": target})
    time.sleep(1)
    moved = groups_titled(b, title)
    went = [t for t in (start, attach, other) if tabs(b).get(t, {}).get("windowId") == target]
    check("n: the group moved to another window takes every tab attached to it",
          len(moved) == 1 and len(went) == 3 and {start, attach, other} <= set(moved[0]["tabIds"]),
          f"groups {moved}, in the new window {went}")
    return b


def launch(exe, restore=False):
    """vcw.launch with the exe named: headed on the invisible desktop, this test's profile, the close questions on.
    restore: Chrome brings back the last session, tabs and groups, as an installed Sumo does when it starts again."""
    if not exe and not restore:
        return vcw.launch(force=True)
    path = exe or f"{sumo_cdp.RUN_DIR_WIN}\\{sumo_cdp.out_name()}\\sumo.exe"
    port = sumo_cdp.free_port(9560)
    args = (f"--user-data-dir={sumo_cdp.win_path(vcw.PROFILE)} --no-first-run --no-default-browser-check "
            f"--mute-audio --remote-debugging-port={port} --remote-allow-origins=* "
            f"--window-size=1200,800 --window-position=0,0 --enable-logging "
            f"--log-file={sumo_cdp.win_path(vcw.LOG)} {vcw.FORCE}"
            f"{' --restore-last-session' if restore else ''}")
    if os.path.exists(vcw.LOG):
        os.remove(vcw.LOG)
    out = vcw.hd("-Action", "launch", "-Exe", path, "-ArgList", args)
    LAUNCHED["pid"] = next((int(line) for line in out if line.strip().isdigit()), None)
    b = sumo_cdp.browser(port)
    time.sleep(5)
    return port, b


def server_port(exe, tries=24):
    """The agent server of the browser this test started: the sumo_server.exe under its install that answers
    /health with this launch's key."""
    if not exe:
        return sumo_cdp.agent_server_port(SERVER["key"], sumo_cdp.out_name())
    install = exe.rsplit("\\", 1)[0]
    ps = (f"$p = Get-CimInstance Win32_Process -Filter \"Name='sumo_server.exe'\" | Where-Object "
          f"{{ $_.ExecutablePath -like '{install}\\*' }}; if ($p) {{ Get-NetTCPConnection -State Listen "
          f"-OwningProcess $p.ProcessId -ErrorAction SilentlyContinue | ForEach-Object {{ $_.LocalPort }} }}")
    for _ in range(tries):
        out = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout
        for port in sorted({int(x) for x in out.split() if x.isdigit()}):
            try:
                req = urllib.request.Request(f"http://127.0.0.1:{port}/health",
                                             headers={sumo_cdp.LAUNCH_KEY_HEADER: SERVER["key"]})
                with urllib.request.urlopen(req, timeout=3) as r:
                    if b'"status"' in r.read():
                        return port
            except Exception:
                pass
        time.sleep(5)
    raise RuntimeError("the agent server never answered /health")


def finish(b, exe):
    """Ends the browser this test started, and with it the invisible desktop."""
    if not exe:
        vcw.finish()
        return
    try:
        b.call("Browser.close")
    except Exception:
        pass
    end = time.time() + 20
    while vcw.windows() and time.time() < end:
        time.sleep(1)
    if vcw.windows() and LAUNCHED["pid"]:
        os.system(f"taskkill.exe /PID {LAUNCHED['pid']} /T /F >/dev/null 2>&1")
    time.sleep(2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--exe", help="an installed sumo.exe (Windows path) instead of the run copy")
    exe = ap.parse_args().exe
    replay = Replay()
    model_srv, model_base = replay.serve()
    shutil.rmtree(PAGES, ignore_errors=True)
    os.makedirs(PAGES)
    for name in ["home", "a", "b", "hand", "x1", "x2", "y1", "y2", "d1", "d2", "m1", "m2", "m3", "m4", "n1",
                 "n-attach", "n-other"]:
        with open(f"{PAGES}/{name}.html", "w") as f:
            f.write(f"<!doctype html><meta charset=utf-8><title>{name}</title><body><h1>{name}</h1></body>")
    pages_srv, pages_port = sumo_cdp.serve(PAGES)
    base = f"http://127.0.0.1:{pages_port}"

    def steps(first, second, hold_last=True, hold=()):
        return [(("tabs", {"action": "new", "url": f"{base}/{first}.html"}), 0 in hold),
                (("tabs", {"action": "new", "url": f"{base}/{second}.html"}), 1 in hold),
                (None, hold_last)]

    replay.add("single", steps("a", "b", hold=(0, 1)))
    replay.add("two-x", steps("x1", "x2"))
    replay.add("two-y", steps("y1", "y2"))
    replay.add("close", steps("d1", "d2"))
    replay.add("restart", [(("tabs", {"action": "new", "url": f"{base}/n1.html"}), False), (None, False)])

    def page_opened(results, index):  # the page id a `tabs new` result names ("opened page 7")
        found = re.search(r"opened page (\d+)", results[index] if len(results) > index else "")
        return int(found[1]) if found else -1

    replay.add("drag", [
        (("tabs", {"action": "new", "url": f"{base}/m1.html"}), False),
        (("tabs", {"action": "new", "url": f"{base}/m2.html"}), False),
        (("tabs", {"action": "new", "url": f"{base}/m3.html"}), True),
        (lambda results: ("navigate", {"page": page_opened(results, 1), "action": "url",
                                       "url": f"{base}/m4.html"}), True),
        (None, True),
    ])

    # The agent server keeps providers and chats in SUMO_DIR: a scratch one, never the user's.
    shutil.rmtree(STATE, ignore_errors=True)
    os.makedirs(STATE)
    os.environ["SUMO_DIR"] = sumo_cdp.win_path(STATE)
    os.environ["WSLENV"] = ":".join(filter(None, [os.environ.get("WSLENV"), "SUMO_DIR"]))

    sumo_cdp.fresh_profile(vcw.PROFILE)
    if not exe:
        sumo_cdp.kill_test_chrome()
    # First run makes the profile; the assistant's server starts on an existing one.
    port, b = launch(exe)
    time.sleep(20)
    finish(b, exe)
    port, b = launch(exe)
    try:
        SERVER["key"] = sumo_cdp.launch_key(port)
        SERVER["url"] = f"http://127.0.0.1:{server_port(exe)}"
        print(f"INFO agent server {SERVER['url']}, replay model at {model_base}", flush=True)
        keep = set(tabs(b))
        for case in (single_run, two_runs, dragged, closing):
            try:
                case(b, replay, model_base, base)
            except Exception as e:
                check(f"{case.__name__}: ran to its end", False, repr(e)[:300])
            finally:
                close_case_tabs(b, keep)
        try:
            b = restarted(b, replay, model_base, base, exe)
        except Exception as e:
            check("restarted: ran to its end", False, repr(e)[:300])
    finally:
        replay.release_all()
        finish(b, exe)
        try:
            b.close()
        except Exception:
            pass
        pages_srv.shutdown()
        model_srv.shutdown()
    print(f"{'FAIL' if FAILED else 'PASS'}: item 17 run tabs ({len(FAILED)} failed)", flush=True)
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
