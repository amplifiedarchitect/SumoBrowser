#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-phone-task-delete.py: a paired phone deletes a scheduled task of the PC. On the test
build, headless, on a test profile; the phone's call is made as SumoLink makes it (its headers).

  1. a task shows on the open Scheduled Tasks page
  2. the phone's DELETE removes it; a second one answers 404 with "gone"
  3. the open page drops it by itself
  4. its alarm goes off once more: nothing runs, nothing fails, the alarm is cleared

Prints PASS/FAIL lines; exits 1 on any FAIL. About a minute.
"""
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/phone-task-delete"
EXT = sumo_cdp.agent_extension_id()
JOB = "5b2c8f9e-1d3a-4c6b-9e7f-0a1b2c3d4e5f"
NAME = "Phone delete check"
ALARM = json.dumps("scheduled-job-" + JOB)
PHONE = {"X-Sumo-Phone-Cdp": "41234", "X-Sumo-Phone-Device": "phone-a"}

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def wait_for(fn, timeout, step=1.0):
    end = time.time() + timeout
    while True:
        v = fn()
        if v or time.time() >= end:
            return v
        time.sleep(step)


def attach(port, kind, part):
    for t in sumo_cdp.targets(port):
        if t.get("type") == kind and part in t.get("url", "") and t.get("webSocketDebuggerUrl"):
            return sumo_cdp.Cdp(t["webSocketDebuggerUrl"])
    return None


def main():
    shutil.rmtree(PROFILE, ignore_errors=True)  # this test's own profile
    port = sumo_cdp.free_port(9620)
    proc = sumo_cdp.launch(PROFILE, port, first_run=False)
    try:
        sumo_cdp.wait_cdp(port)
        key = sumo_cdp.launch_key(port)
        server = sumo_cdp.agent_server_port(key)

        def call(method, path, body=None, headers=None):
            req = urllib.request.Request(
                f"http://127.0.0.1:{server}{path}", method=method,
                data=None if body is None else json.dumps(body).encode(),
                headers={sumo_cdp.LAUNCH_KEY_HEADER: key, "Origin": f"chrome-extension://{EXT}",
                         "Content-Type": "application/json", **(headers or {})})
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    return r.status, json.load(r)
            except urllib.error.HTTPError as e:
                try:
                    return e.code, json.load(e)
                except ValueError:
                    return e.code, {}

        code, out = call("PUT", f"/scheduled-jobs/{JOB}", {
            "name": NAME, "query": "Say hello", "scheduleType": "hourly", "scheduleTime": None,
            "scheduleInterval": 6, "enabled": True, "providerId": None, "lastRunAt": None})
        if code != 200:
            check("0 the task is made", False, f"{code} {str(out)[:200]}")
            return
        page = attach(port, "page", "about:blank")  # the extension's page opens only once it is installed
        sumo_cdp.navigate(page, f"chrome-extension://{EXT}/app.html#/scheduled", settle=3)
        shown = lambda: NAME in (sumo_cdp.evaluate(page, "document.body.innerText") or "")  # noqa: E731
        if not wait_for(shown, 30):
            check("1 the task shows on the open page", False, (sumo_cdp.evaluate(page, "location.href + ' ' + document.body.innerText") or "")[:300])
            return
        check("1 the task shows on the open page", True)

        worker = attach(port, "service_worker", EXT)
        worker.call("Runtime.enable")
        sumo_cdp.evaluate(worker, f"chrome.alarms.create({ALARM}, {{delayInMinutes: 0.5, periodInMinutes: 60}}).then(() => true)")
        alarm = lambda: sumo_cdp.evaluate(page, f"chrome.alarms.get({ALARM}).then(a => !!a)")  # noqa: E731
        check("2 its alarm is set", alarm() is True)
        made = time.time()
        code, out = call("DELETE", f"/schedules/tasks/{JOB}", headers=PHONE)
        check("2 the phone deletes it", code == 200, f"{code} {out}")
        code, out = call("DELETE", f"/schedules/tasks/{JOB}", headers=PHONE)
        check("2 again: it is gone", code == 404 and out.get("gone") is True, f"{code} {out}")
        code, out = call("GET", "/schedules/inbox", headers=PHONE)
        check("2 the phone's list has no such task", code == 200 and not out["tasks"])
        check("3 the open page drops it by itself", bool(wait_for(lambda: not shown(), 40)))

        gone = wait_for(lambda: alarm() is False, 60)
        check("4 the alarm goes off once and is cleared", bool(gone), f"{time.time() - made:.0f} s after the delete")
        time.sleep(3)
        sumo_cdp.evaluate(worker, "true")  # brings in the events that waited
        errors = [e["params"]["exceptionDetails"] for e in worker.events
                  if e.get("method") == "Runtime.exceptionThrown"]
        check("4 nothing fails in the extension", not errors, json.dumps(errors)[:300] if errors else "")
        code, out = call("GET", "/scheduled-job-runs")
        check("4 nothing ran", code == 200 and not out["runs"], f"{len(out.get('runs', []))} runs")
    finally:
        sumo_cdp.close_browser(port, proc)


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
