#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-data-folders.py — two data folders (--user-data-dir) with different logins run at the same time, and neither
sees anything of the other: sign-ins, browser history, the assistant's chats, providers and default, its key and port.
Again after both restart. Headless, on throwaway folders that are deleted at the end.

  1. each signs in to the same site under its own name, adds its own AI provider with its own key, and chats
  2. while both run: each site, history, chat list and provider list shows its own only, and one's key opens nothing at the other
  3. the same after both were closed and started again
  4. everything of a folder is in that folder, and nothing of the other's
  5. (Linux) the usual data folder keeps its assistant in ~/.sumo, also when it is named with --user-data-dir,
     by a link to it too

  verify-data-folders.py                 the build in the out dir's runnable copy
  verify-data-folders.py --linux DIR     a Linux Sumo (its out dir, or an unpacked package)
Prints PASS/FAIL lines; exits 1 on any FAIL."""
import argparse
import concurrent.futures
import glob
import http.server
import json
import os
import re
import shutil
import socketserver
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

EXT = sumo_cdp.agent_extension_id()
failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + str(detail)[:400] if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def wait_for(fn, seconds, step=1.0):
    end = time.time() + seconds
    while True:
        v = fn()
        if v or time.time() >= end:
            return v
        time.sleep(step)


class Stand(http.server.BaseHTTPRequestHandler):
    """A site with a sign-in, and an OpenAI-compatible model that answers with the key it was asked with."""

    def log_message(self, *a):
        pass

    def send(self, body, kind="text/html", cookie=None):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/login/"):
            name = self.path.rsplit("/", 1)[1]
            return self.send(f"<title>{name} signs in</title>ok".encode(), cookie=f"user={name}; Max-Age=86400; Path=/")
        user = re.search(r"user=(\w+)", self.headers.get("Cookie", ""))
        self.send(f"<title>site</title>signed in as {user[1] if user else 'nobody'}".encode())

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        text = "answer for " + self.headers.get("Authorization", "").removeprefix("Bearer ")
        head = {"id": "c1", "created": 1, "model": "stand-in"}
        usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        message = {"role": "assistant", "content": text}
        if not body.get("stream"):
            return self.send(json.dumps({**head, "object": "chat.completion", "usage": usage, "choices": [
                {"index": 0, "message": message, "finish_reason": "stop"}]}).encode(), "application/json")
        chunks = [{**head, "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": message, "finish_reason": None}]},
                  {**head, "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                   "usage": usage}]
        self.send(("".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n").encode(), "text/event-stream")


class Person:
    """One data folder and who uses it."""

    def __init__(self, name, port, profile=None, env=None):
        self.name, self.first_port, self.env = name, port, env
        self.profile = profile or f"{TEST}/{name}"
        self.given = profile is None
        self.chats = []

    def start(self, named=None):
        with starting:
            self.port = SUMO.free_port(self.first_port)
            self.proc = SUMO.start(self.profile if self.given or named else None, self.port, env=self.env)
            sumo_cdp.wait_cdp(self.port, 90)
        if not wait_for(self.answers, 90):
            raise RuntimeError(f"{self.name}: the assistant does not answer on {self.server}")

    def answers(self):
        """Asked with the port and key of this moment: two Sumos started together can pick one port, and one moves on."""
        config = f"{self.profile}/.sumo/config.json"
        if not os.path.exists(config):
            return False
        self.config = json.load(open(config))
        self.server = self.config["ports"]["server"]
        self.key = sumo_cdp.launch_key(self.port)
        return self.call("GET", "/health")[0] == 200

    def close(self):
        check(f"{self.name}: its assistant ends with its Sumo", SUMO.close(self.port, self.proc, self.profile))

    def call(self, method, path, body=None, key=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.server}{path}", method=method,
                                     data=None if body is None else json.dumps(body).encode(),
                                     headers={sumo_cdp.LAUNCH_KEY_HEADER: key or self.key, "Origin": f"chrome-extension://{EXT}",
                                              "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode()
        except OSError as e:
            return 0, str(e)

    def page(self, url, expr, settle=1.5):
        pg = sumo_cdp.page(self.port)
        try:
            sumo_cdp.navigate(pg, url, settle=settle)
            return sumo_cdp.evaluate(pg, expr)
        finally:
            pg.close()

    def set_up(self):
        self.page(f"{SITE}/login/{self.name}", "1")
        code = self.call("PUT", f"/providers/of-{self.name}", {
            "type": "openai-compatible", "name": f"Provider {self.name}", "modelId": "stand-in", "baseUrl": f"{SITE}/v1",
            "contextWindow": 32000, "apiKey": f"key{self.name}"})[0]
        self.call("PUT", "/providers/default", {"providerId": f"of-{self.name}"})
        return code in (200, 201, 204)

    def chat(self):
        chat = str(uuid.uuid4())
        code, out = self.call("POST", "/chat", {"conversationId": chat, "message": f"question of {self.name}"})
        ok = code == 200 and f"answer for key{self.name}" in out
        if ok:
            self.chats.append(chat)
        return ok, "" if ok else f"{code} {out[-300:]}"

    def sees(self):
        """What this person finds in their Sumo."""
        history = self.page(f"chrome-extension://{EXT}/app.html", "chrome.history.search({text: '', maxResults: 100})"
                            ".then(l => l.map(i => i.url + ' ' + i.title).join('\\n'))", 3)
        return {"site": self.page(SITE, "document.body.innerText"), "history": history,
                "chats": self.call("GET", "/conversations")[1], "providers": self.call("GET", "/providers")[1]}


def apart(people, when):
    with concurrent.futures.ThreadPoolExecutor(len(people)) as pool:
        seen = list(pool.map(Person.sees, people))
    for me, mine in zip(people, seen):
        other = next(p for p in people if p is not me)
        check(f"{when}: {me.name} is signed in to the site as {me.name}", mine["site"] == f"signed in as {me.name}", mine["site"])
        own = {"history": f"/login/{me.name}", "chats": me.chats[0], "providers": f"of-{me.name}"}
        for what, text in own.items():
            check(f"{when}: {me.name}'s {what} hold {me.name}'s", text in (mine[what] or ""), "" if text in (mine[what] or "") else mine[what])
        listed = [c["id"] for c in json.loads(mine["chats"])["conversations"]]
        check(f"{when}: {me.name}'s chat list is {me.name}'s chats, all of them", sorted(listed) == sorted(me.chats), listed)
        found = [what for what, text in mine.items() if re.search(rf"{other.name}|{'|'.join(other.chats)}", text or "")]
        check(f"{when}: {me.name} sees nothing of {other.name}", not found, found)
        code = other.call("GET", "/conversations", key=me.key)[0]
        check(f"{when}: {me.name}'s key opens nothing at {other.name}'s assistant", other.server != me.server and code in (401, 403),
              f"port {other.server}, status {code}")


def files_with(folder, words):
    found = []
    for path in glob.glob(folder + "/**/*", recursive=True, include_hidden=True):
        if os.path.isfile(path):
            data = open(path, "rb").read()
            if any(w.encode() in data or w.encode("utf-16le") in data for w in words):
                found.append(os.path.relpath(path, folder))
    return found


def usual_folder():
    """The usual data folder, of a made-up person: a HOME of its own."""
    home = f"{TEST}/home"
    os.makedirs(home)
    env = {k: v for k, v in os.environ.items() if not k.startswith("XDG_CONFIG") and k != "CHROME_USER_DATA_DIR"} | {"HOME": home}
    # A headless Sumo with no folder named takes a temporary one, <the usual folder>-headless/...: its name tells the usual one.
    first = SUMO.start(None, port := SUMO.free_port(9860), env=env)
    sumo_cdp.wait_cdp(port, 90)
    temporary = wait_for(lambda: glob.glob(f"{home}/.config/*-headless"), 30)
    SUMO.close(port, first, home)
    if not temporary:
        check("the usual data folder has a name", False, os.listdir(home + "/.config"))
        return
    profile = temporary[0].removesuffix("-headless")
    config, where, ended = profile + "/.sumo/config.json", [], []
    os.symlink(profile, link := f"{home}/another-name")
    for given in (profile, profile + "/", link):
        again = SUMO.start(given, port, env=env)
        sumo_cdp.wait_cdp(port, 90)
        wait_for(lambda: os.path.exists(config) and os.path.isdir(home + "/.sumo"), 60)
        where.append(json.load(open(config))["directories"].get("state"))
        ended.append(SUMO.close(port, again, profile))
        os.remove(config)
    check("the usual data folder keeps its assistant in ~/.sumo, also when it is named, by a link too", where == [home + "/.sumo"] * 3
          and os.path.isdir(home + "/.sumo") and all(ended), where)


def main():
    global SUMO, TEST, SITE, starting
    ap = argparse.ArgumentParser()
    ap.add_argument("--linux", metavar="DIR")
    args = ap.parse_args()
    SUMO = sumo_cdp.Unpacked(args.linux, bool(args.linux))
    if not glob.glob(f"{SUMO.folder}/**/SumoServer/default/resources/bun_version.txt", recursive=True):
        sys.exit(f"{SUMO.folder}: a Sumo from before release 11 keeps every folder's assistant data in the person's own ~/.sumo")
    TEST = SUMO.test_folder("data-folders-test")
    started, starting = time.time(), threading.Lock()
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Stand)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    SITE = f"http://127.0.0.1:{srv.server_address[1]}"
    people = [Person("Anna", 9820), Person("Berta", 9840)]
    try:
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            list(pool.map(Person.start, people))
            check("both run at the same time", all(p.proc.poll() is None for p in people), [p.server for p in people])
            ready = list(pool.map(Person.set_up, people))
            answers = list(pool.map(Person.chat, people))
            check("each has a provider of its own and gets its own answer in a chat", all(ready) and all(ok for ok, _ in answers), answers)
            apart(people, "both open")
            list(pool.map(Person.close, people))
            list(pool.map(Person.start, people))
            answers = list(pool.map(Person.chat, people))
            check("after a restart each chats on with its own provider", all(ok for ok, _ in answers), answers)
            apart(people, "after a restart")
            list(pool.map(Person.close, people))
        for me, other in (people, people[::-1]):
            state = me.config["directories"].get("state", "")
            check(f"{me.name}'s assistant keeps its data in {me.name}'s folder", state == SUMO.path(me.profile + "/.sumo/assistant")
                  and bool(os.listdir(me.profile + "/.sumo/assistant")), state)
            found = files_with(me.profile, [other.name, *other.chats])
            check(f"no file of {me.name}'s folder names {other.name}", not found, found)
        if SUMO.linux:
            usual_folder()
    except Exception as e:
        check("runs to its end", False, f"{type(e).__name__}: {e}")
    finally:
        for p in people:
            if getattr(p, "proc", None) and p.proc.poll() is None:
                SUMO.close(p.port, p.proc, p.profile, 15)
        if not SUMO.linux:
            sumo_cdp.kill_test_chrome()
        srv.shutdown()
        if not failures:
            time.sleep(2)
            shutil.rmtree(TEST, ignore_errors=True)
    print(f"{'PASS all' if not failures else f'FAIL {len(failures)} (kept: {TEST})'} in {time.time() - started:.0f} s")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
