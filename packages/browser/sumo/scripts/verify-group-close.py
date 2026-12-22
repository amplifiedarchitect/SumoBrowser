#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-group-close.py — closing a tab group that holds a running assistant's tab asks first,
on the test build's run copy, on an invisible Windows desktop
(scripts/windows/hidden-desktop.ps1): nothing appears on the user's screen.

  1. a group whose tab is guarded (CDP Browser.setAgentRunTabs, as the agent server sends it):
     closing the group asks ("asking before closing a group" in the browser log)
  2. while the question is up, no tab of that group has closed
  3. a group without a guarded tab closes at once, without asking

Prints PASS/FAIL lines; exits 1 on any FAIL. Kills only the run copy's processes.
"""
import importlib.util
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sumo_cdp  # noqa: E402

spec = importlib.util.spec_from_file_location("vcw", os.path.join(HERE, "verify-close-warning.py"))
vcw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vcw)
vcw.PROFILE = sumo_cdp.SUMO + "/build/test-profiles/group-close"
vcw.LOG = sumo_cdp.LOGS + "/group-close-test.log"

FAILED = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}: {name}{(' (' + detail + ')') if detail else ''}")
    if not ok:
        FAILED.append(name)


def new_tab(b, title):
    tab = b.call("Browser.createTab", {"url": f"data:text/html,<title>{title}</title>{title}"})
    return tab["tab"]["tabId"]


def group_tabs(b, group_id):
    for group in b.call("Browser.getTabGroups").get("groups", []):
        if group.get("groupId") == group_id:
            return sorted(group.get("tabIds", []))
    return None


def main():
    sumo_cdp.fresh_profile(vcw.PROFILE)
    port, b = vcw.launch(force=True)
    try:
        run_a, run_b = new_tab(b, "Run start"), new_tab(b, "Run page")
        group = b.call("Browser.createTabGroup", {"tabIds": [run_a, run_b], "title": "task"})["group"]["groupId"]
        b.call("Browser.setAgentRunTabs", {"tabIds": [run_a]})
        b.call("Browser.closeTabGroup", {"groupId": group})
        asked = vcw.wait_log(r"asking before closing a group with 1 running tab", 15)
        check("closing a group with a running task asks first", bool(asked))
        time.sleep(2)
        check("nothing closed while the question is up", group_tabs(b, group) == sorted([run_a, run_b]),
              f"group tabs {group_tabs(b, group)}")

        plain = new_tab(b, "Plain")
        other = b.call("Browser.createTabGroup", {"tabIds": [plain], "title": "plain"})["group"]["groupId"]
        b.call("Browser.closeTabGroup", {"groupId": other})
        time.sleep(2)
        check("a group without a running task closes at once", group_tabs(b, other) is None)
    finally:
        try:
            b.close()
        except Exception:
            pass
        vcw.finish()
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
