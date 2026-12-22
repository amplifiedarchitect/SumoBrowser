# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""package-win-toolchain.py — package the installed VS 2026 + Windows SDK as Chromium's
hermetic Windows toolchain (docs/win_cross.md), for Sumo's cross builds from WSL.

Runs on WINDOWS (any Python 3.10+), reading the installed toolchain natively.
It runs depot_tools' own win_toolchain/package_from_installed.py unchanged, with:
  * one MSVC version picked when several are installed (VS 2026 BuildTools here has
    14.51 and 14.44; the stock script insists on exactly one match);
  * background CPU/IO priority (a Chromium build may be running);
  * temp space in the workspace (the hash step unpacks the whole zip once).
Output: <out>\\<hash>.zip (the name is the hash vs_toolchain.py checks after unpacking),
<out>\\<hash>.json (what is inside) and <out>\\CURRENT (the hash the build scripts use).

Usage (Windows Python):
  python package-win-toolchain.py [--msvc 14.51] [--sdk 10.0.28000.0] [--out <dir>]
Defaults put everything in the workspace (the folder that holds the browser checkout):
<workspace>\\build\\toolchain, <workspace>\\depot_tools, <workspace>\\cache\\tmp\\wintc, the
places sumo-paths.sh reads.
"""
import argparse
import ctypes
import datetime
import glob
import hashlib
import json
import os
import sys
import tempfile
import types


# packages\browser\sumo\scripts\windows\<this file> -> the workspace above the checkout
WORKSPACE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vs", default="2026")
    ap.add_argument("--msvc", default="14.51", help="MSVC toolset version prefix to package")
    ap.add_argument("--sdk", default="10.0.28000.0")
    ap.add_argument("--out", default=os.path.join(WORKSPACE, "build", "toolchain"))
    ap.add_argument("--depot-tools", default=os.path.join(WORKSPACE, "depot_tools"))
    ap.add_argument("--tmp", default=os.path.join(WORKSPACE, "cache", "tmp", "wintc"))
    ap.add_argument("--dryrun", action="store_true")
    a = ap.parse_args()

    # Background mode: lowest CPU and I/O priority for this process.
    k32 = ctypes.windll.kernel32
    k32.SetPriorityClass(k32.GetCurrentProcess(), 0x00100000)  # PROCESS_MODE_BACKGROUND_BEGIN

    os.makedirs(a.out, exist_ok=True)
    os.makedirs(a.tmp, exist_ok=True)
    os.environ["TEMP"] = os.environ["TMP"] = a.tmp
    tempfile.tempdir = a.tmp

    # get_toolchain_if_necessary imports this for downloads only; packaging doesn't need it.
    sys.modules["download_from_google_storage"] = types.ModuleType("download_from_google_storage")
    sys.path.insert(0, os.path.join(a.depot_tools, "win_toolchain"))
    import package_from_installed as pfi

    stock_expand = pfi.ExpandWildcards
    want = os.sep + a.msvc + "."

    def expand_one_msvc(root, sub_dir):
        path = os.path.normpath(os.path.join(root, sub_dir))
        matches = glob.glob(path)
        if len(matches) > 1:
            matches = [m for m in matches if want in m + os.sep]
            if len(matches) == 1:
                print(f"  picked {matches[0]}")
                return matches[0]
        return stock_expand(root, sub_dir)

    pfi.ExpandWildcards = expand_one_msvc

    # The stock lookup runs `vswhere -prerelease`, which lists only the full VS
    # editions; this machine has the Build Tools edition, which vswhere reports only
    # with `-products *`. Same parsing otherwise.
    def vs_path_any_edition():
        import subprocess
        out = subprocess.check_output(
            [r"C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe",
             "-products", "*", "-prerelease"], universal_newlines=True)
        paths, path = [], None
        for line in out.splitlines():
            if line.startswith("resolvedInstallationPath: "):
                path = line.split(": ", 1)[1]
            if line.startswith("catalog_productLineVersion: ") and \
                    line.split(": ", 1)[1] == pfi.SUPPORTED_VS_FILESYSTEM_NAME:
                paths.append(path)
        if len(paths) != 1:
            sys.exit(f"want exactly one VS {a.vs} install, vswhere found {paths}")
        print(f"  VS install: {paths[0]}")
        return paths[0]

    pfi.GetVSPath = vs_path_any_edition

    before = set(glob.glob(os.path.join(a.out, "*.zip")))
    os.chdir(a.out)
    sys.argv = ["package_from_installed.py", a.vs, "-w", a.sdk, "--noarm"] + (["-d"] if a.dryrun else [])
    rc = pfi.main()
    if rc or a.dryrun:
        return rc or 0

    new = sorted(set(glob.glob(os.path.join(a.out, "*.zip"))) - before)
    if len(new) != 1:
        sys.exit(f"expected one new zip in {a.out}, found {new}")
    zip_path = new[0]
    tc_hash = os.path.splitext(os.path.basename(zip_path))[0]
    h = hashlib.sha256()
    with open(zip_path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 22), b""):
            h.update(chunk)
    meta = {
        "hash": tc_hash,
        "zip_sha256": h.hexdigest(),
        "zip_bytes": os.path.getsize(zip_path),
        "vs": a.vs,
        "msvc": pfi._vc_tools.rsplit("/", 1)[-1],
        "sdk": a.sdk,
        "arm64": False,
        "created": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
        "made_by": "scripts/windows/package-win-toolchain.py (depot_tools package_from_installed.py)",
    }
    with open(os.path.join(a.out, tc_hash + ".json"), "w", newline="\n") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")
    with open(os.path.join(a.out, "CURRENT"), "w", newline="\n") as f:
        f.write(tc_hash + "\n")
    print("TOOLCHAIN_OK " + json.dumps(meta))
    return 0


if __name__ == "__main__":
    sys.exit(main())
