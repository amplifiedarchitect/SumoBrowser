#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-link.py — Sumo Link's desktop side on the test build,
headless, on a test profile. Nothing of Sumo starts at login: the entry an older Sumo wrote is
removed, looked for in a test registry key (--sumo-link-test-run-key), never the real Run key.

  1. off by default: no sumo-link process, no control port published, no login entry
  2. AI & Agents > Add llama.cpp shows "Use this with SumoLink"; while off it offers "Enable in
     global settings", which opens Settings > Advanced in a new tab, the Sumo Link card ringed and
     in view
  3. the switch turns it on: sumo-link runs from the build's SumoLink folder with its data in the
     profile, the browser publishes its control port, the card reaches "Ready. Pair a device to
     start." (tor connected); it is told its browser (--owner); the login entry starts Sumo itself with no
     window (an older Sumo's helper entry is gone) and follows the card's start switch
  3b. the extension gives the helper the agent server's address and launch key (at start and on its
     alarm), and the helper's status says the agent server proved itself (agent_proven: the review's
     /sumo-link/prove route answers with the agent key, the helper asks with an HMAC of the launch key)
  4. "Pair device" shows the QR; the card reaches "Reachable" (the onion published)
  5. in the llama.cpp dialog, ticking "Use this with SumoLink" sets the helper's AI target to the
     dialog's server; unticking clears it
  6. Sumo closes: the helper and its tor end with it; the next start runs a new helper
  6b. Sumo starts while an earlier helper still runs (an update's restart): the browser publishes the
      new helper's port, and the card reaches the helper
  7. the switch turns it off: the helper exits, the control port is cleared;
     after Sumo closes nothing of Sumo Link runs (no helper, no tor of it)

Prints PASS/FAIL lines; exits 1 on any FAIL. Stops every helper it started (matched by the test
profile's path), whatever happens.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

PROFILE = sumo_cdp.SUMO + "/build/test-profiles/link"
PROFILE_WIN = sumo_cdp.win_path(PROFILE) if os.path.isdir(os.path.dirname(PROFILE)) else ""
LOG = sumo_cdp.LOGS + "/link-test.log"
RUN_KEY = r"Software\SumoLinkTest\Run"
READY = "Ready. Pair a device to start."

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def agent_extension_id():
    return sumo_cdp.agent_extension_id()  # the ID the build used (gn sumo_agent_extension_id)


def ps(command, timeout=60):
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-NonInteractive", "-Command", command],
                       capture_output=True, text=True, timeout=timeout)
    return r.stdout.strip()


def helpers():
    """sumo-link processes of this test profile: [(pid, command line)]."""
    out = ps("Get-CimInstance Win32_Process -Filter \"Name='sumo-link.exe'\" | "
             "ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }")
    found = []
    for line in out.splitlines():
        pid, _, cmd = line.partition("\t")
        if PROFILE_WIN and PROFILE_WIN.lower() in cmd.lower() and pid.strip().isdigit():
            found.append((int(pid), cmd))
    return found


def tors():
    """tor processes whose command line names this test profile (the helper's tor runs on its data dir)."""
    out = ps("Get-CimInstance Win32_Process -Filter \"Name='tor.exe'\" | "
             "ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }")
    return [line for line in out.splitlines() if PROFILE_WIN and PROFILE_WIN.lower() in line.lower()]


def control_file():
    """The running helper's control.json, None while there is none."""
    try:
        with open(PROFILE + "/Sumo Link/control.json", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def stop_helpers():
    for pid, _ in helpers():
        ps(f"Stop-Process -Id {pid} -Force -ErrorAction SilentlyContinue")


def run_entries():
    """The login entries in the test key: {name: command}."""
    out = ps(f"$k = Get-Item -Path 'HKCU:\\{RUN_KEY}' -ErrorAction SilentlyContinue; "
             "if ($k) { $k.Property | ForEach-Object { \"$_`t$($k.GetValue($_))\" } }")
    return dict(line.split("\t", 1) for line in out.splitlines() if "\t" in line)


def starts_sumo_in_the_tray(entries):
    """One entry, Sumo's own: this build's sumo.exe with no window, on this test's profile."""
    return (len(entries) == 1 and all(
        name.startswith("Sumo ") and "\\sumo.exe" in cmd and "--no-startup-window" in cmd
        and "--sumo-start-in-tray" in cmd and "--user-data-dir=" in cmd and "sumo-link" not in cmd for name, cmd in entries.items()))


def wait_for(fn, timeout, step=1.0):
    end = time.time() + timeout
    while True:
        v = fn()
        if v or time.time() >= end:
            return v
        time.sleep(step)


def launch():
    port = sumo_cdp.free_port(9560)
    proc = sumo_cdp.launch(PROFILE, port, first_run=False, log_file=LOG,
                           extra=[f"--sumo-link-test-run-key={RUN_KEY}"])
    b = sumo_cdp.browser(port)
    time.sleep(6)
    return port, proc, b


def close_browser_only(port, proc):
    """Browser.close, then wait for sumo.exe to end on its own (kill-test-chrome would stop the
    helper too, and the helper must end by itself)."""
    try:
        b = sumo_cdp.browser(port)
        b.ws.send('{"id": 1, "method": "Browser.close"}')
        b.close()
    except Exception:
        pass
    try:
        proc.wait(timeout=30)
    except Exception:
        pass
    time.sleep(3)


def open_tab(b, port, url, timeout=20):
    """A new tab at url (one at a time; at most 4 open); its own CDP connection, found by its
    target id, never by URL."""
    tid = b.call("Target.createTarget", {"url": url})["targetId"]
    t = wait_for(lambda: next((x for x in sumo_cdp.targets(port)
                               if x.get("id") == tid and x.get("webSocketDebuggerUrl")), None), timeout)
    if not t:
        raise RuntimeError(f"no tab for {url}")
    pg = sumo_cdp.Cdp(t["webSocketDebuggerUrl"])
    time.sleep(4)
    return pg


def page_tab(port, part):
    for t in sumo_cdp.targets(port):
        if t.get("type") == "page" and part in t.get("url", ""):
            return t
    return None


def js_str(s):
    return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"


PREF = "new Promise(r => chrome.sumo.getPref({}, p => r(p ? p.value : null)))"
STATUS = """(async () => {
  const g = n => new Promise(r => chrome.sumo.getPref(n, p => r(p ? p.value : null)));
  const port = await g('sumo.link.control_port'), token = await g('sumo.link.control_token');
  if (!port || !token) return null;
  try {
    const res = await fetch('http://127.0.0.1:' + port + '/control/status',
                            {headers: {Authorization: 'Bearer ' + token}});
    return await res.json();
  } catch (e) { return null; }
})()"""
CARD_STATUS = "(document.querySelector('[data-testid=sumo-link-status]') || {}).textContent || ''"
CLICK_TEXT = ("(t => {{ const b = [...document.querySelectorAll('button')]"
              ".find(x => x.textContent.trim() === t); b && b.click(); return !!b; }})({})")


def control_port(pg):
    return sumo_cdp.evaluate(pg, PREF.format(js_str("sumo.link.control_port")))


def open_llama_dialog(b, port, ext):
    pg = open_tab(b, port, f"chrome-extension://{ext}/app.html#/settings/ai")
    clicked = wait_for(lambda: sumo_cdp.evaluate(
        pg, "(b => { b && b.click(); return !!b; })(document.querySelector('[aria-label=\"Add llama.cpp\"]'))"),
        15)
    line = clicked and wait_for(lambda: sumo_cdp.evaluate(
        pg, "!!document.querySelector('[data-testid=sumo-link-line]')"), 10)
    return pg, bool(line)


def main():
    if not PROFILE_WIN:
        check("run", False, f"no {os.path.dirname(PROFILE)}")
        return
    ext = agent_extension_id()
    port = proc = None
    ps(f"Remove-Item -Path 'HKCU:\\{RUN_KEY.rsplit(chr(92), 1)[0]}' -Recurse -ErrorAction SilentlyContinue")
    stop_helpers()
    sumo_cdp.fresh_profile(PROFILE)
    try:
        port, proc, b = launch()

        # 1. Off by default.
        time.sleep(4)
        check("1 off by default: no sumo-link process, no tor of it", not helpers() and not tors())
        settings = open_tab(b, port, f"chrome-extension://{ext}/app.html#/settings/advanced")
        check("1 off by default: no control port published", not control_port(settings))
        check("1 off by default: no login entry", run_entries() == {})

        # 2. The assistant's line, and "Enable in global settings".
        dlg, line = open_llama_dialog(b, port, ext)
        check("2 Add llama.cpp shows 'Use this with SumoLink'", line and sumo_cdp.evaluate(
            dlg, "document.querySelector('[data-testid=sumo-link-line]').innerText"
                 ".includes('Use this with SumoLink')") is True)
        check("2 while off it offers 'Enable in global settings'",
              sumo_cdp.evaluate(dlg, CLICK_TEXT.format(js_str("Enable in global settings"))) is True)
        ringed = wait_for(lambda: page_tab(port, "highlight=sumo-link"), 15)
        check("2 it opens Settings > Advanced in a new tab", bool(ringed))
        if ringed:
            hl = sumo_cdp.Cdp(ringed["webSocketDebuggerUrl"])
            time.sleep(4)
            card = sumo_cdp.evaluate(hl, """(() => { const c = document.getElementById('sumo-link');
                if (!c) return null; const r = c.getBoundingClientRect();
                return {ring: c.className.includes('ring-2'),
                        inView: r.top >= 0 && r.top < innerHeight}; })()""") or {}
            check("2 the Sumo Link card is ringed and in view", card.get("ring") and card.get("inView"),
                  str(card))
            hl.close()

        # 3. On: the helper runs, the port is published, tor connects. The card's tab comes to the front
        # first, as when a person clicks the switch: a hidden tab does not poll (it refetches when shown).
        ps(f"New-Item -Path 'HKCU:\\{RUN_KEY}' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\\{RUN_KEY}' "
           "-Name SumoLink -Value 'an older Sumo wrote this'")
        settings.call("Page.bringToFront")
        time.sleep(1)
        check("3 the card's tab is the visible one",
              sumo_cdp.evaluate(settings, "document.visibilityState") == "visible")
        sumo_cdp.evaluate(settings, "document.getElementById('sumo-link-enabled').click(); true")
        running = wait_for(helpers, 30)
        check("3 the switch starts sumo-link from the build, data in the profile",
              len(running) == 1 and "\\SumoLink\\sumo-link.exe" in running[0][1]
              and "Sumo Link" in running[0][1], str(running)[:300])
        check("3 the browser publishes the control port", bool(wait_for(lambda: control_port(settings), 20)))
        ready = wait_for(lambda: sumo_cdp.evaluate(settings, CARD_STATUS) == READY, 150, 2)
        check("3 the card reaches 'Ready' (tor connected)", ready,
              sumo_cdp.evaluate(settings, CARD_STATUS))
        check("3 the helper is told its browser (--owner)",
              bool(running) and re.search(r"--owner \d+", running[0][1]) is not None,
              running[0][1][-120:] if running else "")
        entries = wait_for(lambda: starts_sumo_in_the_tray(run_entries()) and run_entries(), 10) or run_entries()
        check("3 the login entry starts Sumo itself with no window; an older Sumo's helper entry is removed",
              starts_sumo_in_the_tray(entries), str(entries)[:300])
        START = "document.getElementById('sumo-link-start-switch')"
        check("3 the card shows 'Start Sumo when this computer starts', on",
              sumo_cdp.evaluate(settings, f"{START} && {START}.getAttribute('aria-checked')") == "true")
        sumo_cdp.evaluate(settings, f"{START}.click(); true")
        check("3 the start switch off removes the login entry",
              bool(wait_for(lambda: run_entries() == {}, 10)), str(run_entries())[:300])
        sumo_cdp.evaluate(settings, f"{START}.click(); true")
        check("3 the start switch on writes it again",
              bool(wait_for(lambda: starts_sumo_in_the_tray(run_entries()), 10)), str(run_entries())[:300])

        # 3b. The agent target with the launch key, and the real agent server's proof (release-plan §1 "Ports
        #     and keys"; link-security-review O1). Read from the helper's own status, as the card reads it.
        def link_status():
            try:
                with open(PROFILE + "/Sumo Link/control.json") as f:
                    ci = json.load(f)
                req = urllib.request.Request(f"http://127.0.0.1:{ci['port']}/control/status",
                                             headers={"Authorization": f"Bearer {ci['token']}"})
                with urllib.request.urlopen(req, timeout=5) as r:
                    return json.load(r)
            except Exception:
                return {}
        proven = wait_for(lambda: link_status().get("agent_proven") is True, 90, 3)
        st = link_status()
        check("3b the agent server proves itself to the helper (launch key given, agent_proven)", bool(proven),
              f"agent_target set: {bool(st.get('agent_target'))}, agent_proven: {st.get('agent_proven')}")

        # 4. Pairing: the QR, then "Reachable".
        sumo_cdp.evaluate(settings, CLICK_TEXT.format(js_str("Pair device")))
        check("4 'Pair device' shows the QR", bool(wait_for(lambda: sumo_cdp.evaluate(
            settings, "(q => !!q && q.querySelectorAll('path').length > 0)"
                      "(document.querySelector('svg[data-testid=sumo-link-qr]'))"), 20)))
        reach = wait_for(lambda: sumo_cdp.evaluate(settings, CARD_STATUS) == "Reachable", 240, 3)
        check("4 the card reaches 'Reachable' (onion published)", reach,
              sumo_cdp.evaluate(settings, CARD_STATUS))

        # 5. The AI target from the llama.cpp dialog.
        dlg.close()
        dlg, line = open_llama_dialog(b, port, ext)
        base = sumo_cdp.evaluate(dlg, "(document.querySelector('input[name=baseUrl]') || {}).value || ''")
        box = "document.getElementById('sumo-link-use')"
        wait_for(lambda: sumo_cdp.evaluate(dlg, f"!{box}.disabled"), 15)
        sumo_cdp.evaluate(dlg, f"{box}.click(); true")
        tgt = wait_for(lambda: (sumo_cdp.evaluate(dlg, STATUS) or {}).get("ai_target"), 10)
        hostport = re.sub(r"^https?://(localhost|127\.0\.0\.1)", "", base).rstrip("/")
        check("5 ticking sets the AI target to the dialog's server",
              bool(tgt) and bool(base) and hostport.split("/")[0] in tgt, f"{tgt!r} for {base!r}")
        check("5 the box shows ticked", wait_for(lambda: sumo_cdp.evaluate(
            dlg, f"{box}.getAttribute('aria-checked') === 'true'"), 10) is True)
        sumo_cdp.evaluate(dlg, f"{box}.click(); true")
        cleared = wait_for(lambda: (sumo_cdp.evaluate(dlg, STATUS) or {}).get("ai_target") == "", 10)
        check("5 unticking clears it", cleared is True)
        dlg.close()

        # 6. Sumo closes: the helper and its tor end with it; the next start runs a new one.
        pid = running[0][0] if running else None
        settings.close()
        close_browser_only(port, proc)
        check("6 Sumo closes: its helper and its tor end with it",
              bool(wait_for(lambda: not helpers() and not tors(), 30)), f"{helpers()} {str(tors())[:200]}")
        port, proc, b = launch()
        settings = open_tab(b, port, f"chrome-extension://{ext}/app.html#/settings/advanced")
        found = wait_for(lambda: sumo_cdp.evaluate(settings, CARD_STATUS) in (READY, "Reachable"), 150, 2)
        now = helpers()
        check("6 the next start runs a new helper",
              found and len(now) == 1 and now[0][0] != pid,
              f"{now} card {sumo_cdp.evaluate(settings, CARD_STATUS)!r}")

        # 6b. An earlier helper still runs when Sumo starts: its control.json is not the new one's.
        settings.close()
        close_browser_only(port, proc)
        wait_for(lambda: not helpers() and not tors(), 30)
        exe, data, tor = re.match(r'"?(.+?sumo-link\.exe)"? run --data "?(.+?)"? --tor "?(.+?tor\.exe)', now[0][1]).groups()
        ps(f"Start-Process -WindowStyle Hidden -FilePath '{exe}' -ArgumentList 'run --data \"{data}\" --tor \"{tor}\"'")
        earlier = wait_for(control_file, 20)
        port, proc, b = launch()
        settings = open_tab(b, port, f"chrome-extension://{ext}/app.html#/settings/advanced")
        found = wait_for(lambda: sumo_cdp.evaluate(settings, CARD_STATUS) in (READY, "Reachable"), 60, 2)
        new = control_file() or {}
        check("6b Sumo starts while an earlier helper still runs: the card reaches the new one",
              bool(earlier and found and new.get("pid") != earlier["pid"] and control_port(settings) == new.get("port")),
              f"earlier port {(earlier or {}).get('port')}, new {new.get('port')}, published "
              f"{control_port(settings)}, card {sumo_cdp.evaluate(settings, CARD_STATUS)!r}")

        # 7. Off: the helper exits, the port is cleared.
        sumo_cdp.evaluate(settings, "document.getElementById('sumo-link-enabled').click(); true")
        check("7 the switch stops the helper", bool(wait_for(lambda: not helpers(), 20)))
        check("7 the control port is cleared", bool(wait_for(lambda: not control_port(settings), 10)))
        check("7 off: no login entry", bool(wait_for(lambda: run_entries() == {}, 10)), str(run_entries())[:300])
        settings.close()
        close_browser_only(port, proc)
        port = proc = None
        check("7 off, nothing of Sumo Link runs after Sumo closes (no helper, no tor of it)",
              not helpers() and not tors(), str(tors())[:200])
    except Exception as e:
        check("run", False, repr(e))
    finally:
        if port and proc:
            sumo_cdp.close_browser(port, proc)
        stop_helpers()
        ps(f"Remove-Item -Path 'HKCU:\\{RUN_KEY.rsplit(chr(92), 1)[0]}' -Recurse -ErrorAction SilentlyContinue")
    print(f"\n{'FAIL' if failures else 'PASS'}: Sumo Link ({len(failures)} failure(s))")


if __name__ == "__main__":
    main()
    sys.exit(1 if failures else 0)
