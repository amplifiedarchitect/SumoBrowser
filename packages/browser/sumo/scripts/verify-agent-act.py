#!/usr/bin/env python3
"""The assistant's page actions on the test build.

Starts the build headless with a fresh profile and runs verify-agent-act.ts with bun, which drives
the agent's own browser tools (packages/agent) against testdata/agent-gaps.html:
a click that opens confirm() returns at once and act answers it; other tools say a dialog is
open; the diff waits for a late change; a click under a cookie banner reaches its target and
says so; nameless clickables show their words; links show their URL; check leaves an on switch
on; a line break never sends; drag drops; a click that navigates reads the new page; an agent
tab runs focused. Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/agent-act"
PAGE = "file:///" + sumo_cdp.win_path(HERE + "/testdata/agent-gaps.html").replace("\\", "/")


def main():
    sumo_cdp.fresh_profile(PROFILE)
    port = sumo_cdp.free_port(9520)
    sumo_cdp.kill_test_chrome()
    proc = sumo_cdp.launch(PROFILE, port, first_run=False, log_file=sumo_cdp.LOGS + "/verify-agent-act.log")
    try:
        sumo_cdp.browser(port)
        time.sleep(3)
        agent = os.path.normpath(HERE + "/../../../agent")
        r = subprocess.run(["bun", "run", HERE + "/verify-agent-act.ts", str(port), PAGE],
                           cwd=agent, timeout=400)
        return r.returncode
    finally:
        sumo_cdp.close_browser(port, proc)


if __name__ == "__main__":
    sys.exit(main())
