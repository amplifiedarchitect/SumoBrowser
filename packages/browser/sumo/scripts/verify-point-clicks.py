#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-point-clicks.py — Social media mode's clicks land where the model points, on a real browser.

A scripted model (no GPU) runs a Social media mode chat through the real agent server, MCP and browser, headed on
an invisible Windows desktop: screenshot, then click_at on each of a page's buttons, at two page widths. A model
named like Qwen gives its points from 0 to 1000, as Qwen does; another model gives pixels. The page itself says which
button was pressed. verify-run-tabs.py's harness; its own profile and agent state.

  verify-point-clicks.py --exe <sumo.exe>     an unpacked Sumo (Windows path) with the engine under test inside
Prints PASS/FAIL lines; exits 1 on any FAIL."""
import argparse
import importlib.util
import json
import os
import re
import shutil
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sumo_cdp  # noqa: E402

spec = importlib.util.spec_from_file_location("runs", os.path.join(HERE, "verify-run-tabs.py"))
runs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runs)
TEST = sumo_cdp.SUMO + "/build/test-profiles/point-clicks"
runs.vcw.PROFILE = TEST + "-profile"
runs.vcw.LOG = sumo_cdp.LOGS + "/point-clicks-test.log"
STATE, PAGES = TEST + "-state", TEST + "-pages"
# name -> the middle of the button, in thousandths of the view
BUTTONS = {"post": (630, 832), "corner": (965, 60), "low": (40, 950), "middle": (500, 500)}
PAGE = """<!doctype html><meta charset=utf-8><title>none</title><style>body{margin:0}button{position:fixed;width:46px;
height:26px;transform:translate(-50%,-50%)}</style><script>
const pressed=[];for(const [n,[x,y]] of Object.entries(BUTTONS)){const b=document.createElement('button');b.textContent=n
b.style.left=x/10+'vw';b.style.top=y/10+'vh';b.onclick=()=>{pressed.push(n);document.title=pressed.join(' ')}
document.documentElement.append(b)}</script>"""


# At most 5 tabs at once: each case closes its own.
answers = {}  # case -> the chat stream
CASES = (("qwen4-35b-a3b", 1200), ("qwen4-35b-a3b", 820), ("replay", 1200))


def view_of(port, url, width):
    """The page's view in CSS pixels once its window is `width` wide."""
    target = next(t for t in sumo_cdp.targets(port) if t.get("url") == url)
    page = sumo_cdp.Cdp(target["webSocketDebuggerUrl"])
    try:
        window = page.call("Browser.getWindowForTarget")["windowId"]
        page.call("Browser.setWindowBounds", {"windowId": window, "bounds": {"width": width, "height": 800}})
        time.sleep(1.5)
        return sumo_cdp.evaluate(page, "[innerWidth, innerHeight]")
    finally:
        page.close()


def start(replay, model_base, case, tab_id, url, model):
    """A Social media mode chat sent from the tab; returns an event set when its answer has ended."""
    body = {"conversationId": f"00000000-0000-4000-8000-{time.time_ns() // 1000 % 10**12:012d}",
            "message": f"Press the buttons. {replay.tag(case)}", "mode": "agent", "consentMode": "social",
            "target": {"type": "sumo"}, "provider": "openai-compatible", "model": model, "baseUrl": model_base,
            "apiKey": "local", "browserContext": {"activeTab": {"id": tab_id, "url": url}}}
    done = threading.Event()

    def read():
        try:
            answers[case] = runs.request("POST", "/chat", body, timeout=200)
        except Exception as e:
            print(f"INFO {case}: chat stream: {e}", flush=True)
        done.set()

    threading.Thread(target=read, daemon=True).start()
    return done


def tool_answers(stream):
    """What each tool call of a chat stream answered, its pictures left out."""
    lines = [json.loads(line[6:]) for line in stream.decode().splitlines() if line.startswith("data: {")]
    outputs = [e.get("output", e.get("errorText")) for e in lines if e.get("type", "").startswith("tool-output")]
    texts = [[c.get("text", c.get("type")) for c in o.get("content", [])] if isinstance(o, dict) else o for o in outputs]
    return json.dumps(texts)[:1500]


def page_id(results):
    """The test page's number for the browser tools, from the `tabs` list."""
    found = re.search(r"\[(\d+)\] http://127\S*/index\.html", results[0] if results else "")
    return int(found[1]) if found else -1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--exe", required=True)
    exe = ap.parse_args().exe
    replay = runs.Replay()
    model_srv, model_base = replay.serve()
    for folder in (PAGES, STATE):
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
    with open(f"{PAGES}/index.html", "w") as f:
        f.write(PAGE.replace("BUTTONS", json.dumps(BUTTONS)))
    pages_srv, pages_port = sumo_cdp.serve(PAGES)
    url = f"http://127.0.0.1:{pages_port}/index.html"
    os.environ["SUMO_DIR"] = sumo_cdp.win_path(STATE)
    os.environ["WSLENV"] = ":".join(filter(None, [os.environ.get("WSLENV"), "SUMO_DIR"]))
    sumo_cdp.fresh_profile(runs.vcw.PROFILE)
    port, b = runs.launch(exe)      # the first run makes the profile
    time.sleep(12)
    runs.finish(b, exe)
    port, b = runs.launch(exe)
    try:
        runs.SERVER["key"] = sumo_cdp.launch_key(port)
        runs.SERVER["url"] = f"http://127.0.0.1:{runs.server_port(exe)}"
        for model, width in CASES[:3]:
            case = f"{model} {width}"
            tab = runs.new_tab(b, url)
            time.sleep(1.5)
            view = view_of(port, url, width)
            scale = [1000, 1000] if model != "replay" else view
            steps = [(("tabs", {"action": "list"}), False),
                     (lambda r: ("screenshot", {"page": page_id(r)}), False)]
            steps += [(lambda r, x=x, y=y: ("act", {"page": page_id(r), "kind": "click_at",
                                                    "x": round(x * scale[0] / 1000),
                                                    "y": round(y * scale[1] / 1000)}), False)
                      for x, y in BUTTONS.values()]
            replay.add(case, [*steps, (None, False)])
            start(replay, model_base, case, tab, url, model).wait(90)
            time.sleep(1)
            title = runs.tabs(b)[tab].get("title", "")
            runs.check(f"{model}, view {view[0]}x{view[1]}: every button pressed, each by its own click",
                       title.split() == list(BUTTONS), f"pressed: {title!r}")
            if title.split() != list(BUTTONS):
                print(f"INFO the calls' answers: {tool_answers(answers.get(case, b''))}", flush=True)
            b.call("Browser.closeTab", {"tabId": tab})
    finally:
        replay.release_all()
        runs.finish(b, exe)
        pages_srv.shutdown()
        model_srv.shutdown()
    print(f"{'FAIL' if runs.FAILED else 'PASS'}: clicks at a point ({len(runs.FAILED)} failed)", flush=True)
    return 1 if runs.FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
