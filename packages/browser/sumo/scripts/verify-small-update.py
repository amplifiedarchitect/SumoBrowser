#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-small-update.py: a release's small update (release/small_update.py), on Windows, against the Sumo that is
installed for this user, which it only reads. Nothing is installed: a stand-in takes the place of setup.exe and of
the full installer. It writes down what it was given and ends.

  verify-small-update.py UPDATE.exe NEW_mini_installer.exe      (UPDATE has changes from the installed version)

  1. the rebuild makes the release's own setup.exe and chrome.7z, byte for byte
  2. the whole program runs setup on them with the arguments it got, returns its exit code, leaves no files behind
  3. another version installed, a changed file, setup failing: the full installer is downloaded and run instead
  4. a download that isn't the release's installer is never run
Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import copy
import functools
import hashlib
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "release")]
import small_update  # noqa: E402
import sumo_cdp  # noqa: E402

CSC = "/mnt/c/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
WORK = Path(sumo_cdp.SUMO) / "build/small-update"
STAND_IN = r"""
using System; using System.IO; using System.Reflection; using System.Security.Cryptography;
[assembly: AssemblyVersion("1.0.0.0")]
class P { static int Main(string[] args) {
  string me = Assembly.GetExecutingAssembly().Location, hash = "";
  foreach (string a in args) if (a.StartsWith("--uncompressed-archive=")) using (var f = File.OpenRead(a.Substring(23)))
    hash = BitConverter.ToString(SHA256.Create().ComputeHash(f)).Replace("-", "").ToLower();
  File.AppendAllText(@"REPORT", Path.GetFileName(me) + "|" + string.Join(" ", args) + "|" + hash + "\n");
  return Path.GetFileName(me) == "setup.exe" ? SETUP_CODE : FULL_CODE; } }
"""
failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + str(detail) if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def stand_in(folder: Path, report: Path, name: str, setup_code=0, full_code=0) -> Path:
    source, exe = folder / f"{name}.cs", folder / f"{name}.exe"
    source.write_text(STAND_IN.replace("REPORT", small_update.windows_path(report.parent) + "\\" + report.name)
                      .replace("SETUP_CODE", str(setup_code)).replace("FULL_CODE", str(full_code)))
    subprocess.run([CSC, "/nologo", "/target:winexe", f"/out:{exe.name}", source.name], cwd=folder, check=True,
                   capture_output=True)
    return exe


def run(exe: Path, *args):
    t = time.time()
    code = subprocess.run([str(exe), *args], timeout=600).returncode
    return code, time.time() - t


def unpack(update: Path, folder: Path) -> dict:
    """The package behind the program, as small_update.py wrote it."""
    archive = folder.parent / "read.7z"
    archive.write_bytes(small_update.read_package(update))
    small_update.seven_zip("x", "-y", f"-o{folder}", archive)
    archive.unlink()
    image = update.read_bytes()
    (folder.parent / "stub.exe").write_bytes(image[:small_update.end_of_sections(image)])
    return json.loads((folder / "update.json").read_text())


def main():
    update, installer = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    temp_win = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command", "[IO.Path]::GetTempPath()"], capture_output=True,
                              text=True).stdout.strip()
    temp = Path(subprocess.run(["wslpath", "-u", temp_win], capture_output=True, text=True).stdout.strip())
    left = lambda: {p.name for p in temp.iterdir() if p.name.startswith("scoped_dir")}  # noqa: E731
    log = lambda: (temp / "sumo_updater.log").read_text(errors="replace")               # noqa: E731
    release = small_update.Release(installer, WORK / "work")

    with tempfile.TemporaryDirectory(dir=WORK) as tmp:
        tmp = Path(tmp)
        folder, report = tmp / "package", tmp / "report.txt"
        package = unpack(update, folder)
        installed = subprocess.run([sumo_cdp.PS, "-NoProfile", "-Command",
                                    "(Get-ItemProperty HKCU:\\Software\\Sumo).pv"], capture_output=True,
                                   text=True).stdout.strip()
        if installed not in package["from"]:
            sys.exit(f"the installed Sumo is {installed or 'missing'}; this update is from {', '.join(package['from'])}")

        # 1. The rebuild on its own, from the program as it ships.
        out = tmp / "rebuilt"
        out.mkdir()
        code, seconds = run(update, f"--sumo-step-rebuild={small_update.windows_path(out)}")
        check("1 the rebuild finishes", code == 0, f"exit code {code}, {seconds:.0f} s")
        for f in (release.setup, release.archive):
            made = out / f.name
            check(f"1 {f.name} is the release's, byte for byte",
                  made.is_file() and small_update.sha256(made) == release.hash(f))
        if failures:
            print(log())
        shutil.rmtree(out)

        # A download server for the full installer, on this PC only.
        site = tmp / "site"
        site.mkdir()
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(site))
        http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
        server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()

        def variant(name, change=None, setup_code=0, full_code=0, wrong_download=False):
            """The same update with stand-ins for setup.exe and the full installer; `change` edits update.json."""
            parts = tmp / f"{name}-package"
            shutil.copytree(folder, parts)
            setup = stand_in(tmp, report, f"{name}-setup", setup_code, full_code)
            full = site / f"{name}.exe"
            shutil.copy(setup, full)
            p = copy.deepcopy(package)
            entry = p["from"][installed]
            data = setup.read_bytes()
            (parts / "standin").write_bytes(data)
            entry["setup"] = {"size": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                              "parts": [{"size": len(data), "data": "standin"}]}
            p["full"] = {"url": f"http://127.0.0.1:{server.server_address[1]}/{full.name}", "size": len(data),
                         "sha256": hashlib.sha256(data).hexdigest()}
            if wrong_download:
                full.write_bytes(data + b"x")
            if change:
                change(p, entry)
            exe = tmp / f"{name}-update.exe"
            work = tmp / f"{name}-work"
            work.mkdir()
            parts.rename(work / "package")
            small_update.write(p, work / "package", tmp / "stub.exe", exe)
            report.unlink(missing_ok=True)
            before = left()
            code, seconds = run(exe, "--silent")
            lines = [ln.split("|") for ln in report.read_text().splitlines()] if report.exists() else []
            check(f"{name}: no files left behind", left() <= before, left() - before or "")
            shutil.rmtree(work)
            return code, seconds, lines

        code, seconds, ran = variant("2 small", None)
        check("2 setup runs once, on the release's archive, with --silent",
              len(ran) == 1 and ran[0][0] == "setup.exe" and "--silent" in ran[0][1].split()
              and ran[0][2] == release.hash(release.archive), f"{seconds:.0f} s")
        check("2 the exit code is setup's", code == 0, code)

        def other_version(p, entry):
            p["from"] = {"1.2.3.4": entry}

        def changed_file(p, entry):
            next(x for x in entry["archive"]["parts"] if "patch" in x)["old_sha256"] = "0" * 64

        for name, change, setup_code in (("3 other version", other_version, 0), ("3 changed file", changed_file, 0),
                                         ("3 setup fails", None, 7)):
            code, seconds, ran = variant(name, change, setup_code=setup_code)
            wanted = ["setup.exe", "full-setup.exe"] if setup_code else ["full-setup.exe"]
            check(f"{name}: the full installer runs with --silent",
                  [r[0] for r in ran] == wanted and ran[-1][1] == "--silent" and code == 0, f"{ran}, exit code {code}")
        code, _, ran = variant("3 full installer fails", other_version, full_code=9)
        check("3 the full installer's exit code comes through", code == 9, code)
        code, _, ran = variant("4 wrong download", other_version, wrong_download=True)
        check("4 a download with the wrong SHA-256 never runs", not ran and code != 0, f"{ran}, exit code {code}")
        server.shutdown()

    print(f"\n{'FAIL' if failures else 'PASS'}: small update ({len(failures)} failure(s))")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
