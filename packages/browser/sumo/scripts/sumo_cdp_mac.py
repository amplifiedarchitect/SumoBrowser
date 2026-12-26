# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""sumo_cdp_mac.py — the Mac's side of sumo_cdp.py. With SUMO_TEST_MAC=<ssh name> and SUMO_OUT_NAME=Mac<major>-<cpu> a check
runs here and drives the build on that Mac: these functions stand in for the ones of the same name.
SUMO_OUT_NAME can also be a folder on the Mac that holds a Sumo.app, taken from a release's .dmg.

The build, the test's profiles and files are in the Mac's ~/sumo-build. Ports are forwarded over ssh, loopback to
loopback, by the connection the ssh name keeps open (ControlMaster).
"""
import atexit
import functools
import os
import shlex
import subprocess

import sumo_cdp

__all__ = ["chrome_path", "free_port", "fresh_profile", "kill_test_chrome", "launch", "process_ports", "scratch_sumo_dir",
           "serve", "win_path"]
MAC = os.environ["SUMO_TEST_MAC"]


def run(command):
    """The output of a shell command on the Mac."""
    return subprocess.run(["ssh", MAC, command], stdin=subprocess.DEVNULL, capture_output=True, text=True).stdout


BASE = run("cd ~/sumo-build && pwd -P").strip()   # as the processes name it: the folder is behind a link
TESTS = BASE + "/tests"


def app(out=None):
    return os.path.join(BASE, "chromium-src.noindex/src/out", out or sumo_cdp.out_name(), "Sumo.app")


def chrome_path(out=None):
    return app(out) + "/Contents/MacOS/Sumo"


def _forward(kind, port, to=None):
    """A port over ssh until the check ends: L opens it here to the Mac's `to`, R opens it on the Mac to this box's."""
    route = [f"-{kind}", f"{port}:127.0.0.1:{to or port}", MAC]
    subprocess.run(["ssh", "-O", "forward", *route], check=True, capture_output=True)
    atexit.register(subprocess.run, ["ssh", "-O", "cancel", *route], capture_output=True)


@functools.cache
def _port_here(port):
    """The port on this box that leads to the Mac's `port`: another number, as a Sumo running here may use the same one."""
    here = _free_port_here(port + 20000, 60)
    _forward("L", here, port)
    return here


def _copy(path):
    there = f"{TESTS}/{os.path.relpath(path, sumo_cdp.SUMO)}"
    folder = "/" if os.path.isdir(path) else ""
    run(f"mkdir -p {shlex.quote(os.path.dirname(there))}")
    subprocess.run(["rsync", "-a", "--delete", path + folder, f"{MAC}:{there}{folder}"], check=True)
    return there


def win_path(path):
    """Where a file or folder of this box is on the Mac. A test's own files are copied there, a file with the folder it is in
    (a page links to its neighbors); a profile stays as it is."""
    if path.startswith(sumo_cdp.HERE):
        _copy(path if os.path.isdir(path) else os.path.dirname(path))
    return f"{TESTS}/{os.path.relpath(path, sumo_cdp.SUMO)}"


def fresh_profile(path_fs, local_state=None, preferences=None):
    _fresh_profile_here(path_fs, local_state, preferences)
    _copy(path_fs)


def scratch_sumo_dir():
    os.environ["SUMO_DIR"] = TESTS + "/assistant"


def free_port(preferred, span=60):
    taken = {line.rsplit(":", 1)[-1] for line in run("lsof -nP -iTCP -sTCP:LISTEN -Fn").splitlines() if line.startswith("n")}
    port = _free_port_here(preferred, span)
    while str(port) in taken:
        port = _free_port_here(port + 1, span)
    return port


def launch(profile_fs, port, extra=(), first_run=True, log_file=None, out=None, url="about:blank", window=False):
    """A headless Sumo, or one with a window: only that one quits when macOS asks it to."""
    if port:
        _forward("L", port)
    args = sumo_cdp.launch_args(profile_fs, port, extra, first_run, log_file, out, url)
    if window:
        args.remove("--headless=new")
    # Over ssh the login keychain is locked: the profile's key comes from a stand-in.
    command = ["exec", "env", "SUMO_DIR=" + os.environ["SUMO_DIR"], args[0], "--use-mock-keychain", *args[1:]]
    return subprocess.Popen(["ssh", MAC, shlex.join(command)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def kill_test_chrome(out=None):
    run(f"pkill -9 -f {shlex.quote('^' + app(out) + '/')}")


def process_ports(exe_name, out=None):
    exe = exe_name.removesuffix(".exe")
    pids = run(f"pgrep -f {shlex.quote('^' + app(out) + '/.*/' + exe + '( |$)')}").split()
    if not pids:
        return []
    names = run(f"lsof -nP -a -p {','.join(pids)} -iTCP -sTCP:LISTEN -Fn").splitlines()
    return sorted({(a, _port_here(int(p))) for a, p in (n[1:].rsplit(":", 1) for n in names if n.startswith("n"))})


def serve(directory):
    server, port = _serve_here(directory)
    _forward("R", port)
    return server, port


_fresh_profile_here, _free_port_here, _serve_here = sumo_cdp.fresh_profile, sumo_cdp.free_port, sumo_cdp.serve
