#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-human-input.py: Social media mode types and clicks like a person, and an answer's links open what they name.
packages/agent's own source (bun, a scratch home) on the test build's browser, headed on an invisible desktop, with a
scripted model (no GPU). The page itself notes every key, every character and every mouse move, by its clock.

  social   the question goes into the chat box key by key, the mouse travels to what it clicks and holds the button
  auto     the same steps in Auto stay as fast as they were
  links    a page of results whose items have long addresses, as Amazon's: the model answers with the page of results
           (as Qwen did), with an address cut, and with the search itself; the first two must open the item

Prints PASS/FAIL lines; exits 1 on any FAIL. About a minute. Stops only what it started."""
import importlib.util
import json
import os
import re
import shutil
import statistics
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sumo_cdp  # noqa: E402

spec = importlib.util.spec_from_file_location("own", os.path.join(HERE, "verify-own-tab.py"))
own = importlib.util.module_from_spec(spec)
spec.loader.exec_module(own)
rt, check = own.rt, own.check
ROOT = own.ROOT = sumo_cdp.SUMO + "/build/test-profiles/human-input"
rt.vcw.PROFILE = ROOT + "/profile"
rt.vcw.LOG = sumo_cdp.LOGS + "/human-input-test.log"

QUESTION = "Find me the cheapest TV stand for my 55 inch Hisense"
CHAT = """<!doctype html><meta charset=utf-8><title>chat</title><style>body{margin:0}textarea,button{position:fixed}
textarea{left:200px;top:420px;width:500px;height:60px}button{left:720px;top:430px;width:70px;height:40px}</style>
<textarea id=box></textarea><button id=send>Send</button><script>
const s={chars:[],keys:0,moves:[],downs:[],ups:[],sent:null,scripted:0},now=()=>performance.now(),box=document.all.box
box.addEventListener('input',e=>{s.chars.push([now(),box.value.length]);s.scripted+=!e.isTrusted})
addEventListener('keydown',()=>s.keys++);addEventListener('mousemove',e=>s.moves.push([e.clientX,e.clientY]))
addEventListener('mousedown',()=>s.downs.push(now()));addEventListener('mouseup',()=>s.ups.push(now()))
document.all.send.onclick=()=>{s.sent=box.value}</script>"""
ITEMS = {"jar3": "JARHETUN TV Stand for 55 Inch TV, 3-Tier Open Shelves, Rustic Brown",
         "furi": "Furinno JAYA Large Entertainment Stand for TV Up to 55 Inch, Blackwood",
         "oak1": "Homail TV Stand for 55 Inch TV, Oak", "blk1": "HOOBRO TV Stand for 55 Inch TV, Black"}


def item(base, name):
    return f"{base}/item-{name}.html?dib={'eyJ2IjoiMSJ9' * 40}&name={name}"


def chat(replay, model_base, case, tab, url, mode, answers):
    body = {"conversationId": f"00000000-0000-4000-8000-{time.time_ns() // 1000 % 10**12:012d}",
            "message": f"Work on this page. {replay.tag(case)}", "mode": "agent", "consentMode": mode,
            "target": {"type": "sumo"}, "provider": "openai-compatible", "model": "replay", "baseUrl": model_base,
            "apiKey": "local", "browserContext": {"activeTab": {"id": tab, "url": url}}}
    done = threading.Event()

    def read():
        try:
            lines = rt.request("POST", "/chat", body, timeout=200).decode().splitlines()
            events = [json.loads(line[6:]) for line in lines if line.startswith("data: {")]
            answers[case] = "".join(e.get("delta", "") for e in events if e.get("type") == "text-delta")
        except Exception as e:
            print(f"INFO {case}: chat stream: {e}", flush=True)
        done.set()

    threading.Thread(target=read, daemon=True).start()
    return done


def page_id(results):
    found = re.search(r"\[(\d+)\] http://127\S*/", results[0] if results else "")
    return int(found[1]) if found else -1


def main():
    shutil.rmtree(ROOT, ignore_errors=True)  # this test's own folder
    os.makedirs(ROOT + "/pages")
    os.makedirs(ROOT + "/state")
    os.makedirs(rt.vcw.PROFILE)
    pages_srv, pages_port = sumo_cdp.serve(ROOT + "/pages")
    base = f"http://127.0.0.1:{pages_port}"
    files = {"chat": CHAT, "results": "<!doctype html><title>results</title>" + "".join(
        f"<p><a href='{item(base, n)}'>{title}</a>" for n, title in ITEMS.items())}
    files |= {f"item-{n}": f"<!doctype html><title>item {n}</title><h1>{title}</h1>" for n, title in ITEMS.items()}
    for name, text in files.items():
        with open(f"{ROOT}/pages/{name}.html", "w") as f:
            f.write(text)
    replay, answers = rt.Replay(), {}
    model_srv, model_base = replay.serve()
    for srv in (pages_srv, model_srv):
        srv.handle_error = lambda *_: None  # a closing browser drops its connections

    def act(**args):
        return lambda r: ("act", {"page": page_id(r), "diff": "none", **args})

    for mode in ("social", "auto"):
        replay.add(mode, [(("tabs", {"action": "list"}), False),
                          (act(kind="type_at", x=300, y=450, text=QUESTION), False),
                          (act(kind="click_at", x=755, y=450), False), (None, False)])
    results = f"{base}/results.html?q=55+inch+tv+stand"
    replay.add("links", [(("tabs", {"action": "list"}), False), (lambda r: ("snapshot", {"page": page_id(r)}), False),
                         (f"1. [JARHETUN TV Stand, 3-Tier Open Shelves, Rustic Brown]({results}) $44.99\n"
                          f"2. [Furinno JAYA Large Entertainment Stand]({item(base, 'furi')[:300 + len(base)]}…) $61.49\n"
                          f"3. [All the 55 inch TV stands]({results})", False)])
    replay.add("open", [(("tabs", {"action": "list"}), False), (lambda r: ("snapshot", {"page": page_id(r)}), False),
                        (lambda r: ("navigate", {"page": page_id(r), "url": f"{item(base, 'oak1')[:300 + len(base)]}…"}), False),
                        (None, False)])

    os.environ["SUMO_DIR"] = sumo_cdp.win_path(ROOT + "/state")
    sumo_cdp.kill_test_chrome()
    port, b = rt.launch(None)
    server = None
    try:
        server, rt.SERVER["url"] = own.repo_server(port)
        keep = set(rt.tabs(b))

        def run(case, url, mode, read="1"):
            tab = rt.new_tab(b, url)
            time.sleep(1.2)
            began = time.time()
            chat(replay, model_base, case, tab, url, mode, answers).wait(90)
            took = time.time() - began
            target = next((t for t in sumo_cdp.targets(port) if t.get("url", "").startswith(base)), None)
            said = own.in_page(target, read) if target else None
            rt.close_case_tabs(b, keep)
            return said, took

        for mode in ("social", "auto"):
            s, took = run(mode, f"{base}/chat.html", mode, "s")
            times = [t for t, _ in s["chars"]]
            gaps = [round(b - a) for a, b in zip(times, times[1:])] or [0]
            hold = [round(up - down) for down, up in zip(s["downs"], s["ups"])]
            said = f"{len(times)} characters in {(times[-1] - times[0]) / 1000 if times else 0:.1f} s, gaps " \
                   f"{min(gaps)}-{max(gaps)} ms, middle {statistics.median(gaps):.0f}; {len(s['moves'])} mouse moves; " \
                   f"button held {hold} ms; the run took {took:.0f} s"
            check(f"{mode}: the whole question was typed and sent", s["sent"] == QUESTION, repr(s["sent"]))
            check(f"{mode}: every character came from a key", len(times) == s["keys"] - sum(c.isupper() for c in QUESTION) * (mode == "social")
                  and not s["scripted"], f"{s['keys']} key presses")
            if mode == "auto":
                check("auto: as fast as before", times[-1] - times[0] < 1500, said)
                continue
            check("social: one character at a time", all(n == i + 1 for i, (_, n) in enumerate(s["chars"])))
            check("social: typed at a person's pace, unevenly", 60 <= statistics.median(gaps) <= 260 and min(gaps) >= 30
                  and len(set(gaps)) > 15, said)
            check("social: the mouse travels there and the button is held", len(s["moves"]) >= 20 and min(hold) >= 35, str(hold))

        run("links", results, "auto")
        links = dict(re.findall(r"\[([^\]]+)\]\(([^)]+)\)", answers.get("links", "")))
        first, second, third = [*links.values(), "", "", ""][:3]
        check("links: an item's link to the page of results opens the item", first == item(base, "jar3"), first[:90])
        check("links: an address that was cut opens the item", second == item(base, "furi"), second[:90])
        check("links: the search's own link stays", third == results, third[:90])
        title, _ = run("open", results, "auto", "document.title")
        check("links: the assistant opens a cut address itself", title == "item oak1", str(title))
    finally:
        replay.release_all()
        if server:
            server.terminate()
            server.wait(10)
        rt.finish(b, None)
        pages_srv.shutdown()
        model_srv.shutdown()
    print(f"{'FAIL' if rt.FAILED else 'PASS'}: human input and links ({len(rt.FAILED)} failed)", flush=True)
    return 1 if rt.FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
