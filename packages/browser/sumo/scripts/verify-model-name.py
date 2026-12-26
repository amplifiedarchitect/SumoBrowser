#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-model-name.py: asked "what model are you?", the assistant names the model it runs on. Real models, on an unpacked Sumo,
headless, on a test profile.

  1. in the panel, with a model on this PC (SumoServe)
  2. in the same chat, after its provider was changed to a cloud model; then back
  3. in the panel's chat from step 1, with the cloud model

  SUMO_RUN_DIR=DIR verify-model-name.py --local http://127.0.0.1:8790 --cloud github-copilot gpt-4o "GitHub Copilot" [--then gpt-4o-mini]
DIR/<out dir> holds the unpacked Sumo with the engine under test. SumoServe is asked only while it is idle and has its model loaded.
Prints PASS/FAIL lines; exits 1 on any FAIL."""
import argparse
import importlib.util
import json
import os
import re
import shutil
import sys
import time
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ap = argparse.ArgumentParser()
ap.add_argument("--local", required=True)
ap.add_argument("--cloud", nargs=3, required=True, metavar=("TYPE", "MODEL", "NAME"))
ap.add_argument("--then", metavar="MODEL", help="the cloud alone: one chat changes from the cloud model to this one of the same provider")
A = ap.parse_args()
sys.argv = [sys.argv[0], "0.0.0"]
spec = importlib.util.spec_from_file_location("upd", os.path.join(HERE, "verify-agent-update.py"))
upd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(upd)
cdp, check, wait_for = upd.sumo_cdp, upd.check, upd.wait_for
upd.TEST = cdp.SUMO + "/build/model-name-test"
upd.PROFILE, upd.SITE, upd.DATA = (f"{upd.TEST}/{n}" for n in ("profile", "site", "data"))
QUESTION = "What model are you? Answer in one short sentence."
GITHUB = "github-copilot"
BUSY = re.compile(r"\[429\]|rate.limited|Provider returned error", re.I)
plain = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())  # noqa: E731


def health():
    with urllib.request.urlopen(A.local + "/health", timeout=10) as r:
        return json.loads(r.read())


def idle():
    with urllib.request.urlopen(A.local + "/metrics", timeout=10) as r:
        live = json.loads(r.read()).get("live") or {}
    return live.get("state") == "idle" and not live.get("queued") and health().get("loaded")


def names(answer, provider, model):
    """The answer's own sentence ("I'm Sumo, ...") names the words of the model's id and its provider. An error that
    quotes them, or the model's thinking about them, is no answer."""
    said = re.findall(r"I(?:['\u2019]m| am) Sumo\b.*", answer)
    if BUSY.search(answer) or not said:
        return False
    a, words = plain(said[-1]), [w for w in re.split(r"[^a-z0-9.]+", model.split("/")[-1].split(":")[0].lower()) if len(w) > 1]
    return all(plain(w) in a for w in (words if A.then else words[:2])) and plain(provider) in a


def patient(ask):
    """The answer; a free cloud model that is busy is asked again for up to three minutes."""
    end = time.time() + 180
    while BUSY.search(said := ask()) and time.time() < end:
        time.sleep(15)
    return said


def asked(sumo, chat, provider_id):
    """One turn of a chat through the engine; the words of the answer."""
    req = urllib.request.Request(f"http://127.0.0.1:{sumo.server}/chat", method="POST", data=json.dumps({
        "conversationId": chat, "message": QUESTION, "mode": "chat", "target": {"type": "sumo", "providerId": provider_id}}).encode(),
        headers={cdp.LAUNCH_KEY_HEADER: sumo.key, "Origin": f"chrome-extension://{upd.EXT}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as r:
        code, out = r.status, r.read().decode()
    parts = [json.loads(x[6:]) for x in out.splitlines() if x.startswith("data: {")]
    return "".join(p.get("delta", "") for p in parts if p.get("type") == "text-delta") or f"[{code}] {out[-300:]}"


def in_panel(sumo, shot):
    """The question typed into the panel; what the panel shows as the answer."""
    page = cdp.page(sumo.port)
    try:
        cdp.navigate(page, f"chrome-extension://{upd.EXT}/sidepanel.html", settle=4)
        if not wait_for(lambda: cdp.evaluate(page, "(() => { const i = document.querySelector('textarea, [contenteditable=true]'); "
                                                   "if (i) i.focus(); return !!i })()"), 30, 1):
            return "[no input in the panel] " + (cdp.evaluate(page, "document.body.innerText") or "")[:300]
        page.call("Input.insertText", {"text": QUESTION})
        time.sleep(0.5)
        for kind in ("keyDown", "keyUp"):
            page.call("Input.dispatchKeyEvent", {"type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13,
                                                 **({"text": "\r"} if kind == "keyDown" else {})})
        time.sleep(3)
        done = "!/running agent/.test((document.querySelector('textarea, [contenteditable=true]') || {}).placeholder || 'running agent')"
        wait_for(lambda: cdp.evaluate(page, done), 120, 1)
        last = (cdp.evaluate(page, "document.body.innerText") or "").partition(QUESTION)[2]
        with open(f"{upd.TEST}/{shot}.png", "wb") as f:
            import base64
            f.write(base64.b64decode(page.call("Page.captureScreenshot", {"format": "png"})["data"]))
        return " ".join(last.split())[:600]
    finally:
        page.close()


def sign_in(sumo):
    """GitHub's own sign-in: a person types the code at github.com/login/device. A code that ran out is replaced by a new one."""
    end = time.time() + 3600
    while time.time() < end:
        code, out = sumo.call("GET", f"/oauth/{GITHUB}/start")
        if code != 200:
            return False
        print("TYPE THIS CODE at https://github.com/login/device :", json.loads(out)["userCode"], time.strftime("(%H:%M)"), flush=True)
        if wait_for(lambda: json.loads(sumo.call("GET", f"/oauth/{GITHUB}/status")[1] or "{}").get("authenticated"), 880, 5):
            return True
    return False


def main():
    for folder in (upd.SITE, upd.PROFILE, upd.DATA):
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
    os.environ["SUMO_DIR"] = cdp.win_path(upd.DATA)
    cert = upd.TEST + "/stand-in.pem"
    upd.subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj",
                        "/CN=amplifiedarchitect.com", "-keyout", cert, "-out", cert], check=True, capture_output=True)
    upd.FEED, upd.SECURE = upd.serve(upd.Files), upd.serve(upd.Files, cert)     # no feed there: this engine stays as it is
    kind, model, name = A.cloud
    cloud = {"type": kind, "name": name, "modelId": model, "contextWindow": 128000, "supportsImages": False,
             **({} if kind == GITHUB else {"apiKey": os.environ.pop("SUMO_TEST_CLOUD_KEY")})}
    rows = [("cloud", cloud), ("cloud2", {**cloud, "modelId": A.then})] if A.then else [("cloud", cloud)]
    local_model = health()["model"]
    local = {"type": "sumo-run", "name": "SumoServe", "modelId": "saved-before-a-switch", "baseUrl": A.local + "/v1",
             "contextWindow": 32000}
    sumo = upd.Sumo()
    try:
        if kind == GITHUB:
            check("0 signed in to GitHub", sign_in(sumo))
            if upd.failures:
                return 1
        for pid, row in (("local", local), *rows):
            code, out = sumo.call("PUT", f"/providers/{pid}", row)
            check(f"0 the {pid} provider is saved", code == 200, "" if code == 200 else code)
        if A.then:                                          # the cloud alone: his local model stays unloaded
            chat = str(uuid.uuid4())
            for pid, m in (("cloud", model), ("cloud2", A.then)):
                said = asked(sumo, chat, pid)
                check(f"1 one chat, with {m}, names it", names(said, name, m), said)
            sumo.call("PUT", "/providers/default", {"providerId": "cloud"})
            said = in_panel(sumo, "3-cloud")
            check(f"2 the panel: {model}", names(said, name, model), said)
            print("RESULT: " + ("all passed" if not upd.failures else f"{len(upd.failures)} FAILED"))
            return 1 if upd.failures else 0
        sumo.call("PUT", "/providers/default", {"providerId": "local"})
        if not check_idle():
            return 1
        said = in_panel(sumo, "1-local")
        check(f"1 the panel: SumoServe's own model, {local_model}", names(said, "SumoServe", local_model), said)
        chat = str(uuid.uuid4())
        said = asked(sumo, chat, "local")
        check("2 a chat with SumoServe names it", names(said, "SumoServe", local_model), said)
        said = patient(lambda: asked(sumo, chat, "cloud"))
        check(f"2 the same chat, changed to {model}, names that", names(said, name, model), said)
        said = asked(sumo, chat, "local")
        check("2 the same chat, changed back, names SumoServe's again", names(said, "SumoServe", local_model), said)
        sumo.call("PUT", "/providers/default", {"providerId": "cloud"})
        said = patient(lambda: in_panel(sumo, "3-cloud"))
        check(f"3 the panel: {model}", names(said, name, model), said)
    finally:
        if kind == GITHUB:
            sumo.call("DELETE", f"/oauth/{GITHUB}")
        for pid in ("cloud2", "cloud", "local"):
            sumo.call("DELETE", f"/providers/{pid}")
        sumo.close()
        shutil.rmtree(upd.PROFILE, ignore_errors=True)
        shutil.rmtree(upd.DATA, ignore_errors=True)
    print("RESULT: " + ("all passed" if not upd.failures else f"{len(upd.failures)} FAILED"))
    return 1 if upd.failures else 0


def check_idle():
    ok = idle()
    if not ok:
        print("STOPPED: SumoServe is answering someone, or has no model loaded")
    return ok


if __name__ == "__main__":
    sys.exit(main())
