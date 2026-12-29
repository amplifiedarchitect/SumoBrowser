# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""sumo_cdp.py — small helpers the Sumo test scripts share (net-audit.py,
verify-drm-notice.py): launch a test build headless and muted with its own
profile, talk CDP to it, serve local test pages, stop it cleanly.

Never opens a window: every launch is --headless=new --mute-audio, Chrome logs to
a file (never --enable-logging=stderr), and only the test build's own processes
are ever stopped (kill-test-chrome.sh matches $SUMO_RUN_DIR/<out dir>).

Paths come from sumo-paths.sh (same folder), the one home of the build layout.
SUMO_TEST_MAC=<ssh name>: the build on that Mac instead (sumo_cdp_mac.py).
"""
import functools
import http.server
import json
import os
import re
import shlex
import shutil
import socket
import socketserver
import subprocess
import tempfile
import threading
import time
import urllib.request

import websocket  # websocket-client

HERE = os.path.dirname(os.path.abspath(__file__))


def _layout():
    """The build layout from sumo-paths.sh: the environment when a script sourced it
    already, else what sourcing it prints."""
    if "SUMO_RUN_DIR_WIN" in os.environ:
        return dict(os.environ)
    out = subprocess.run(["bash", "-c", 'source "$0" && env -0', HERE + "/sumo-paths.sh"],
                         capture_output=True, check=True).stdout.decode()
    return dict(kv.split("=", 1) for kv in out.split("\0") if "=" in kv)


LAYOUT = _layout()
SUMO = LAYOUT["SUMO"]
LOGS = LAYOUT["SUMO_LOGS"]
RUN_DIR = LAYOUT["SUMO_RUN_DIR"]
RUN_DIR_WIN = LAYOUT["SUMO_RUN_DIR_WIN"]
PS = LAYOUT["SUMO_POWERSHELL"]
# More browser switches for every launch of a check (the filter-list job's --sumo-filters-url, so an official
# build keeps the lists under test instead of fetching the published ones a minute after it starts).
TEST_ARGS = shlex.split(os.environ.get("SUMO_TEST_ARGS", ""))


def out_name():
    name = os.environ.get("SUMO_OUT_NAME") or LAYOUT.get("SUMO_OUT_NAME")
    if not name:
        raise SystemExit("set SUMO_OUT_NAME (no Chromium tree to name the out dir from)")
    return name


def chrome_path(out=None):
    return f"{RUN_DIR}/{out or out_name()}/sumo.exe"


def win_path(p):
    return subprocess.run(["wslpath", "-w", p], capture_output=True, text=True, check=True).stdout.strip()


def kill_test_chrome(out=None):
    subprocess.run(["bash", HERE + "/kill-test-chrome.sh", out or out_name()],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def free_port(preferred, span=60):
    """First port from `preferred` that Windows can bind on 127.0.0.1. Ports here can
    stay taken after a test browser exits: with WSL's mirrored networking a loopback
    port a Linux client talked to is sometimes kept by Windows, invisible to netstat
    (e.g. 9333, 9335, 9343). Asking Windows avoids a dead CDP port."""
    script = (f"foreach ($p in {preferred}..{preferred + span}) {{ try {{ "
              "$l = [System.Net.Sockets.TcpListener]::new([ipaddress]::Loopback, $p); "
              "$l.Start(); $l.Stop(); $p; break } catch {} }")
    try:
        out = subprocess.run([PS, "-NoProfile", "-Command", script], capture_output=True,
                             text=True, timeout=30).stdout.split()
        return int(out[0]) if out else preferred
    except Exception:
        return preferred


def fresh_profile(path_fs, local_state=None, preferences=None):
    """Empty profile dir; optional Local State / Default/Preferences JSON seeds."""
    shutil.rmtree(path_fs, ignore_errors=True)
    os.makedirs(path_fs + "/Default", exist_ok=True)
    if local_state is not None:
        with open(path_fs + "/Local State", "w") as f:
            json.dump(local_state, f)
    if preferences is not None:
        with open(path_fs + "/Default/Preferences", "w") as f:
            json.dump(preferences, f)


def scratch_sumo_dir():
    """Every Sumo a test starts keeps the assistant's data (providers, sign-ins, chats) in a scratch folder.
    Without SUMO_DIR it is the user's own ~/.sumo, which every Sumo they run shares: a test build would
    change the database their own Sumo uses. A caller that set SUMO_DIR keeps its folder."""
    if not os.environ.get("SUMO_DIR"):
        scratch = LAYOUT["SUMO_TEST_DATA_DIR"]
        os.makedirs(scratch, exist_ok=True)
        os.environ["SUMO_DIR"] = win_path(scratch)
    names = [n for n in os.environ.get("WSLENV", "").split(":") if n]
    if "SUMO_DIR" not in names:
        os.environ["WSLENV"] = ":".join(names + ["SUMO_DIR"])


def launch(profile_fs, port, extra=(), first_run=True, log_file=None, out=None, url="about:blank"):
    """Start the test build headless + muted on a fresh CDP port. Returns Popen. url=None opens
    what the profile would at a normal start (its last-active profiles, for example).
    port=None starts it as a user does, with no debugging port typed in."""
    return subprocess.Popen(launch_args(profile_fs, port, extra, first_run, log_file, out, url), cwd=RUN_DIR, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def launch_args(profile_fs, port, extra, first_run, log_file, out, url):
    args = [chrome_path(out), "--headless=new", "--mute-audio",
            "--autoplay-policy=user-gesture-required", "--disable-gpu",
            "--no-default-browser-check"]
    if port:
        args += [f"--remote-debugging-port={port}", "--remote-allow-origins=*"]
    args += [f"--user-data-dir={win_path(profile_fs)}", "--window-size=1280,900"]
    if not first_run:
        args.append("--no-first-run")
    if log_file:
        args += ["--enable-logging", f"--log-file={win_path(log_file)}"]
    return args + TEST_ARGS + list(extra) + ([url] if url else [])


def wait_cdp(port, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=2) as r:
                return json.load(r)
        except Exception:
            time.sleep(1)
    raise RuntimeError(f"no CDP answer on :{port} after {timeout}s")


def targets(port):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5) as r:
        return json.load(r)


class Cdp:
    """One CDP websocket (browser or page). call() waits for its own reply and
    keeps the events that arrive meanwhile in self.events."""

    def __init__(self, ws_url, timeout=30):
        self.ws = websocket.create_connection(ws_url, timeout=timeout, suppress_origin=True)
        self.next_id = 0
        self.events = []

    def call(self, method, params=None, session=None, timeout=30):
        self.next_id += 1
        msg = {"id": self.next_id, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        self.ws.send(json.dumps(msg))
        end = time.time() + timeout
        while time.time() < end:
            self.ws.settimeout(max(0.1, end - time.time()))
            m = json.loads(self.ws.recv())
            if m.get("id") == self.next_id:
                if "error" in m:
                    raise RuntimeError(f"{method}: {m['error']}")
                return m.get("result", {})
            self.events.append(m)
        raise TimeoutError(method)

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def browser(port):
    return Cdp(wait_cdp(port)["webSocketDebuggerUrl"])


def page(port, timeout=30):
    """CDP connection to the first ordinary page tab (opens one if none)."""
    end = time.time() + timeout
    while time.time() < end:
        for t in targets(port):
            if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                return Cdp(t["webSocketDebuggerUrl"])
        time.sleep(1)
    raise RuntimeError("no page target")


def navigate(pg, url, settle=8):
    pg.call("Page.enable")
    pg.call("Page.navigate", {"url": url})
    time.sleep(settle)


def evaluate(pg, expr, timeout=30):
    r = pg.call("Runtime.evaluate", {"expression": expr, "returnByValue": True,
                                     "awaitPromise": True}, timeout=timeout)
    return r.get("result", {}).get("value")


def close_browser(port, proc, out=None, wait=20):
    """Browser.close over CDP (lets Chrome finish its net-log), then make sure."""
    try:
        b = browser(port)
        b.ws.send(json.dumps({"id": 1, "method": "Browser.close"}))
        b.close()
    except Exception:
        pass
    try:
        proc.wait(timeout=wait)
    except Exception:
        pass
    time.sleep(3)
    kill_test_chrome(out)


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(directory):
    """Serve `directory` on 127.0.0.1 (a random port; Windows reaches it through
    WSL's mirrored networking). Returns (server, port); server.shutdown() to stop."""
    handler = functools.partial(_QuietHandler, directory=directory)
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


# --- the agent server's keys ----------------------
def agent_extension_id():
    """The agent's ID in the build: Sumo's, or a contributor's developer key's, which build_sumo_agent.sh writes
    beside the CRX (prep.py and gn sumo_agent_extension_id read the same file)."""
    dev = os.path.join(HERE, "../../resources/binaries/sumo_agent/extension_id")
    return open(dev).read().strip() if os.path.isfile(dev) else "ecofhaglfmcenbodjofeljcmbjidndea"


AGENT_EXTENSION_ID = agent_extension_id()
LAUNCH_KEY_HEADER = "X-Sumo-Key"


def launch_key(port, timeout=60):
    """The agent server's per-launch key, read the way Sumo's extension reads it
    (chrome.sumo.getPref in its service worker). Needs a hand-typed CDP port.
    The key stays in this process: never print it."""
    expr = ("new Promise(r => chrome.sumo.getPref('sumo.server.launch_key', "
            "p => r(p && p.value)))")
    end = time.time() + timeout
    while time.time() < end:
        for t in targets(port):
            if (t.get("type") == "service_worker" and t.get("webSocketDebuggerUrl")
                    and t.get("url", "").startswith(f"chrome-extension://{AGENT_EXTENSION_ID}/")):
                try:
                    sw = Cdp(t["webSocketDebuggerUrl"], timeout=8)
                    try:
                        key = evaluate(sw, expr, timeout=8)
                    finally:
                        sw.close()
                except (OSError, RuntimeError, websocket.WebSocketException):
                    continue   # a worker that is just starting or stopping never answers: ask the next one
                if isinstance(key, str) and len(key) == 64:
                    return key
        time.sleep(2)
    raise RuntimeError("the agent extension never gave the launch key")


def process_ports(exe_name, out=None):
    """The TCP ports the test build's `exe_name` processes listen on, with each
    local address: [(address, port)]."""
    out = out or out_name()
    ps = (f"$p = Get-CimInstance Win32_Process -Filter \"Name='{exe_name}'\" | Where-Object "
          f"{{ $_.ExecutablePath -like '{RUN_DIR_WIN}\\{out}\\*' }}; if ($p) {{ "
          f"Get-NetTCPConnection -State Listen -OwningProcess $p.ProcessId -ErrorAction SilentlyContinue "
          f"| ForEach-Object {{ \"$($_.LocalAddress) $($_.LocalPort)\" }} }}")
    lines = subprocess.run([PS, "-NoProfile", "-Command", ps], capture_output=True,
                           text=True).stdout.split("\n")
    found = set()
    for line in lines:
        parts = line.strip().split()
        if len(parts) == 2 and parts[1].isdigit():
            found.add((parts[0], int(parts[1])))
    return sorted(found)


class Unpacked:
    """An unpacked Sumo for Windows or Linux, started headless on a test's own data folder."""

    def __init__(self, folder=None, linux=False):
        self.folder, self.linux = os.path.abspath(folder or f"{RUN_DIR}/{out_name()}"), linux
        self.path = str if linux else win_path
        self.program = self.folder + ("/sumo" if linux else "/sumo.exe")
        self.server = "linux-x64/resources/bin/sumo_server" if linux else "windows-x64/resources/bin/sumo_server.exe"

    def test_folder(self, name):
        """An empty folder for a test's data folders, on the system's own disk: a Windows disk is very slow for Linux."""
        folder = os.path.join(tempfile.gettempdir(), "sumo-" + name) if self.linux else f"{SUMO}/build/{name}"
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
        return folder

    def free_port(self, preferred):
        if not self.linux:
            return free_port(preferred, 19)
        for port in range(preferred, preferred + 19):
            with socket.socket() as s:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                try:
                    s.bind(("127.0.0.1", port))   # never a connect: WSL lets one to a free port wait for minutes
                    return port
                except OSError:
                    pass
        raise RuntimeError(f"no free port from {preferred}")

    def start(self, profile, port, extra=(), sumo_dir=None, log_file=None, url="about:blank", env=None):
        """profile=None: the usual data folder of env's HOME (Linux only: on Windows it is the person's own).
        sumo_dir=None: the assistant's data goes where Sumo itself puts it."""
        assert profile or (self.linux and env and env.get("HOME") != os.environ.get("HOME")), "never the person's own folder"
        env = dict(env or os.environ)
        env.pop("SUMO_DIR", None)
        env["WSLENV"] = ":".join(n for n in env.get("WSLENV", "").split(":") if n and n != "SUMO_DIR")
        if sumo_dir:
            env["SUMO_DIR"] = self.path(sumo_dir)
            env["WSLENV"] = (env["WSLENV"] + ":SUMO_DIR").lstrip(":")
        args = [self.program, "--headless=new", "--mute-audio", "--autoplay-policy=user-gesture-required", "--disable-gpu",
                "--no-first-run", "--no-default-browser-check", "--window-size=1280,900", f"--remote-debugging-port={port}",
                "--remote-allow-origins=*"]
        if profile:
            args.append(f"--user-data-dir={self.path(profile)}")
        if self.linux:
            args.append("--password-store=basic")
        if log_file:
            args += ["--enable-logging", f"--log-file={self.path(log_file)}"]
        return subprocess.Popen(args + TEST_ARGS + list(extra) + [url], cwd=self.folder, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)

    def close(self, port, proc, profile, wait=40):
        """As a person closes Sumo: this one only. True when its assistant ended with it."""
        try:
            b = browser(port)
            b.ws.send(json.dumps({"id": 1, "method": "Browser.close"}))
            b.close()
        except Exception:
            pass
        try:
            proc.wait(wait)
        except subprocess.TimeoutExpired:
            pass
        end = time.time() + wait
        while time.time() < end:
            if not self.engines(profile)[profile]:
                return True
            time.sleep(1)
        return False

    def engines(self, *profiles):
        """The assistant's programs of these data folders: {profile: [(version of the download it runs, or None for the
        installed one's own code, process id)]}. All run from the program folder, so only the command line tells whose
        each is. The short runs that ask a download for its version are left out."""
        if self.linux:
            out = subprocess.run(["ps", "-ww", "-eo", "pid=,args="], capture_output=True, text=True).stdout.splitlines()
            rows = [ln.strip().partition(" ")[::2] for ln in out if "sumo_server " in ln]
        else:
            out = subprocess.run([PS, "-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='sumo_server.exe'\" | "
                                  "% { \"$($_.ProcessId) $($_.ExecutablePath) $($_.CommandLine)\" }"],
                                 capture_output=True, text=True).stdout.splitlines()
            rows = [ln.strip().partition(" ")[::2] for ln in out if ln.strip()]
        found = {}
        for profile in profiles:
            mine = (self.path(profile) + ("/.sumo/" if self.linux else "\\.sumo\\")).lower()
            found[profile] = [((m := re.search(r"[\\/]\.sumo[\\/](?:code|versions)[\\/]([\d.]+)[\\/]", line)) and m[1], pid)
                              for pid, line in rows if mine in line.lower() and "--version" not in line]
        return found


def agent_server_port(key, out=None, tries=24):
    """The test build's agent server port: the sumo_server.exe port that answers
    /health with the launch key."""
    for _ in range(tries):
        for _addr, p in process_ports("sumo_server.exe", out):
            try:
                req = urllib.request.Request(f"http://127.0.0.1:{p}/health",
                                             headers={LAUNCH_KEY_HEADER: key})
                with urllib.request.urlopen(req, timeout=3) as r:
                    if b'"status"' in r.read():
                        return p
            except Exception:
                pass
        time.sleep(5)
    raise RuntimeError("the test build's agent server never answered /health")


if os.environ.get("SUMO_TEST_MAC"):
    from sumo_cdp_mac import *
scratch_sumo_dir()
