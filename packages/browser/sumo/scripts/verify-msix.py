#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-msix.py — the Store package (research/release-plan.md section 9) of the build under test.

  1. make-msix.py packs the build (makeappx checks the manifest) and signs it with this PC's test
     certificate
  2. the package installs (Add-AppxPackage) with its own manifest: Sumo as a full-trust app, the
     http/https and HTML/PDF handlers, the sumo.exe alias, the startup task off
  3. Sumo starts from the package through its alias (headless, a test profile): sumo.exe runs from
     the package folder
  4. Sumo Link on: the helper runs from the package, Windows has the package's startup task on, and no
     HKCU Run entry is written (the test key, --sumo-link-test-run-key); "Start Sumo when this computer
     starts" turns the task off and on
  5. Sumo Link off: the helper exits and the startup task is off
  6. the package uninstalls; nothing of it runs and its startup task is gone

Steps 2-6 need the test certificate trusted on this PC (Local Machine, Trusted People): that is one
admin step, by the PC's owner. Until then they are reported as an INFO line, not run.

With --package FILE (make-msix.py --sign-copy: the Store upload with a test signature) steps 2-6 run on
that file, under the Store's own name and publisher; it stops if a Sumo from the Store is installed.

Only the test package (the test certificate's publisher) is ever installed or removed; a Sumo from
the Store has another publisher and is never touched. Prints PASS/FAIL/INFO lines; exits 1 on any FAIL.
"""
import glob
import json
import os
import re
import subprocess
import sys
import time
import zipfile
from xml.etree import ElementTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = "AmplifiedArchitect.Sumo"
PUBLISHER = "CN=Amplified Architect Sumo Test"
CER = sumo_cdp.SUMO + "/sigs/sumo-msix-test.cer"
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/msix"
LOG = sumo_cdp.LOGS + "/msix-test.log"
RUN_KEY = r"Software\SumoMsixTest\Run"
TASK_ID = "Sumo"
STATES = {0: "off", 1: "off by the user", 2: "on"}

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)
    return ok


def ps(command, timeout=120):
    r = subprocess.run([sumo_cdp.PS, "-NoProfile", "-NonInteractive", "-Command", command],
                       capture_output=True, text=True, errors="replace", timeout=timeout)
    return r.stdout.strip() + ("\n" + r.stderr.strip() if r.returncode and r.stderr.strip() else "")


def ps_json(command, timeout=120):
    out = ps(f"{command} | ConvertTo-Json -Depth 4 -Compress", timeout)
    try:
        return json.loads(out) if out else None
    except ValueError:
        return None


def test_package():
    """The installed test package: {Name, PackageFamilyName, InstallLocation, Status, ...} or None."""
    return ps_json(f"Get-AppxPackage -Name {NAME} | Where-Object {{ $_.Publisher -eq '{PUBLISHER}' }} | "
                   "Select-Object -First 1 PackageFullName,PackageFamilyName,InstallLocation,"
                   "@{n='Status';e={$_.Status.ToString()}},@{n='SignatureKind';e={$_.SignatureKind.ToString()}}")


def remove_test_package():
    ps(f"Get-AppxPackage -Name {NAME} | Where-Object {{ $_.Publisher -eq '{PUBLISHER}' }} | Remove-AppxPackage",
       timeout=300)


def processes_in(folder):
    """[(pid, name, command line)] of the processes whose executable is inside folder."""
    if not folder:
        return []
    rows = ps_json("Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "
                   f"'{folder}\\*' }} | Select-Object ProcessId,Name,CommandLine") or []
    rows = rows if isinstance(rows, list) else [rows]
    return [(r["ProcessId"], r["Name"], r.get("CommandLine") or "") for r in rows]


def stop_processes_in(folder):
    for pid, _, _ in processes_in(folder):
        ps(f"Stop-Process -Id {pid} -Force -ErrorAction SilentlyContinue")


def task_state(family):
    """The package's startup task state (the registry Windows keeps it in), or None when absent."""
    out = ps("(Get-ItemProperty -Path 'HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\"
             f"CurrentVersion\\AppModel\\SystemAppData\\{family}\\{TASK_ID}' -Name State "
             "-ErrorAction SilentlyContinue).State")
    return int(out) if out.isdigit() else None


def run_entries():
    """The names in the test's Run key: Sumo's own is "Sumo", with a suffix for a data folder of its own."""
    return ps(f"(Get-Item -Path 'HKCU:\\{RUN_KEY}' -ErrorAction SilentlyContinue).Property -join ', '")


def wait_for(fn, timeout, step=1.0):
    end = time.time() + timeout
    while True:
        v = fn()
        if v or time.time() >= end:
            return v
        time.sleep(step)


def agent_extension_id():
    return sumo_cdp.agent_extension_id()  # the ID the build used (gn sumo_agent_extension_id)


def certificate_trusted():
    out = ps(f"$c = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 "
             f"'{sumo_cdp.win_path(CER)}'; "
             "@(Get-ChildItem Cert:\\LocalMachine\\TrustedPeople, Cert:\\LocalMachine\\Root | "
             "Where-Object Thumbprint -eq $c.Thumbprint).Count")
    return out.strip().isdigit() and int(out.strip()) > 0


def set_pref(pg, name, on):
    return sumo_cdp.evaluate(pg, f"new Promise(r => chrome.sumo.setPref('{name}', "
                                 f"{'true' if on else 'false'}, ok => r(ok)))")


def packed():
    """Step 1: the build packed and signed; its path, or None."""
    r = subprocess.run([sys.executable, os.path.join(HERE, "make-msix.py")], capture_output=True, text=True,
                       errors="replace", timeout=1800)
    found = re.findall(r"^package \(\d+ MB\): (.+\.msix)$", r.stdout, re.M)
    if not check("1 make-msix.py packs and signs the build", r.returncode == 0 and len(found) == 1
                 and "signed with the test certificate" in r.stdout, (r.stderr or r.stdout)[-300:].strip()):
        return None
    return found[0]


def store_copy(package):
    """Step 1 for the Store upload's signed copy: its identity becomes the one under test."""
    global NAME, PUBLISHER, CER
    with zipfile.ZipFile(package) as z:
        signed = "AppxSignature.p7x" in z.namelist()
        identity = ElementTree.fromstring(z.read("AppxManifest.xml")).find("{*}Identity")
    NAME, PUBLISHER = identity.get("Name"), identity.get("Publisher")
    CER = sumo_cdp.SUMO + "/sigs/sumo-msix-store-test.cer"
    if not check("1 the Store upload's copy is signed", signed, f"{NAME}, {PUBLISHER}"):
        return None
    installed = test_package()
    if installed and installed.get("SignatureKind") == "Store":
        check("1 no Sumo from the Store on this PC", False, installed["PackageFullName"])
        return None
    return package


def main():
    package = store_copy(sys.argv[2]) if sys.argv[1:2] == ["--package"] else packed()
    if not package:
        return
    print(f"INFO package: {os.path.basename(package)}", flush=True)

    if not certificate_trusted():
        print("INFO install not run: the test certificate is not trusted on this PC yet (Local Machine > Trusted "
              "People: one admin step, by the PC's owner)", flush=True)
        return

    ext = agent_extension_id()
    remove_test_package()
    ps(f"Remove-Item -Path 'HKCU:\\{RUN_KEY.rsplit(chr(92), 1)[0]}' -Recurse -ErrorAction SilentlyContinue")
    folder = None
    family = None
    proc_port = None
    try:
        # 2. Install; the manifest as Windows registered it.
        out = ps(f"Add-AppxPackage -Path '{sumo_cdp.win_path(package)}' -ErrorAction Stop; 'OK'", timeout=600)
        pkg = test_package()
        if not check("2 the package installs", out.endswith("OK") and pkg and pkg.get("Status") == "Ok",
                     out[-300:]):
            return
        folder = pkg["InstallLocation"]
        family = pkg["PackageFamilyName"]
        print(f"INFO installed: {pkg['PackageFullName']}", flush=True)
        xml = ps(f"(Get-AppxPackageManifest -Package '{pkg['PackageFullName']}').OuterXml")
        for what, pattern in [("full trust", r'Capability Name="runFullTrust"'),
                              ("http", r'Protocol Name="http"'), ("https", r'Protocol Name="https"'),
                              (".html", r"<uap:FileType>\.html</uap:FileType>"),
                              (".pdf", r"<uap:FileType>\.pdf</uap:FileType>"),
                              ("the sumo.exe alias", r'ExecutionAlias Alias="sumo\.exe"'),
                              ("the startup task, off", r'StartupTask TaskId="Sumo" Enabled="false"'),
                              ("its start in the tray",
                               r'Parameters="--no-startup-window --sumo-start-in-tray"')]:
            check(f"2 the manifest declares {what}", re.search(pattern, xml) is not None)
        state = task_state(family)
        check("2 the startup task starts off", state in (None, 0), STATES.get(state, str(state)))

        # 3. Start Sumo from the package, through its alias (that gives it the package's identity).
        sumo_cdp.fresh_profile(PROFILE)
        port = sumo_cdp.free_port(9580)
        args = ["--headless=new", "--mute-audio", "--disable-gpu", "--no-first-run",
                "--no-default-browser-check", f"--remote-debugging-port={port}", "--remote-allow-origins=*",
                f"--user-data-dir={sumo_cdp.win_path(PROFILE)}", "--enable-logging",
                f"--log-file={sumo_cdp.win_path(LOG)}", f"--sumo-link-test-run-key={RUN_KEY}", "about:blank"]
        arglist = ",".join("'" + a.replace("'", "''") + "'" for a in args)
        ps(f"Start-Process -FilePath (Join-Path $env:LOCALAPPDATA 'Microsoft\\WindowsApps\\sumo.exe') "
           f"-ArgumentList {arglist} -WindowStyle Hidden")
        proc_port = port
        try:
            sumo_cdp.wait_cdp(port, 60)
        except RuntimeError as e:
            check("3 Sumo starts from the package", False, str(e))
            return
        pg = sumo_cdp.page(port)
        sumo_cdp.navigate(pg, "chrome://version", settle=3)
        exe = sumo_cdp.evaluate(pg, "(document.getElementById('executable_path') || {}).textContent || ''") or ""
        check("3 Sumo runs from the package folder", exe.lower().startswith(folder.lower()), exe)

        # 4. Sumo Link on: the helper runs; Sumo starts with the computer through the startup task, not the Run entry.
        sumo_cdp.navigate(pg, f"chrome-extension://{ext}/app.html#/settings/advanced", settle=6)
        check("4 the switch takes", set_pref(pg, "sumo.link.enabled", True) is True)

        def link_helpers():
            return [p for p in processes_in(folder) if p[1].lower() == "sumo-link.exe"]
        helpers = wait_for(link_helpers, 45)
        check("4 sumo-link runs from the package", bool(helpers),
              helpers[0][2][:200] if helpers else "none")

        def task_is(wanted, name):
            ok = wait_for(lambda: task_state(family) in wanted, 20)
            check(name, ok, STATES.get(task_state(family), "absent"))
        task_is((2,), "4 the startup task is on")
        check("4 the start switch takes", set_pref(pg, "sumo.link.start_at_login", False) is True)
        task_is((0, None), "4 the start switch turns the task off")
        set_pref(pg, "sumo.link.start_at_login", True)
        task_is((2,), "4 the start switch turns it on again")
        check("4 no Run entry is written", run_entries() == "", run_entries())

        # 5. Sumo Link off.
        check("5 the switch takes", set_pref(pg, "sumo.link.enabled", False) is True)
        check("5 sumo-link exits", wait_for(lambda: not link_helpers(), 30))
        task_is((0, None), "5 the startup task is off")
        pg.close()
    finally:
        # 6. Close Sumo and uninstall the test package.
        if proc_port:
            try:
                b = sumo_cdp.browser(proc_port)
                b.ws.send('{"id": 1, "method": "Browser.close"}')
                b.close()
            except Exception:
                pass
            time.sleep(5)
        stop_processes_in(folder)
        remove_test_package()
        ps(f"Remove-Item -Path 'HKCU:\\{RUN_KEY.rsplit(chr(92), 1)[0]}' -Recurse -ErrorAction SilentlyContinue")
        if folder:
            check("6 the package uninstalls", test_package() is None)
            check("6 nothing of it runs", not processes_in(folder))
            check("6 its startup task is gone", task_state(family) is None)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # a crash is a failure, never a pass
        check("run", False, f"{type(e).__name__}: {e}")
    print("PASS all" if not failures else f"FAIL {len(failures)} check(s): {', '.join(failures)}")
    sys.exit(1 if failures else 0)
