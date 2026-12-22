#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-link-tray-linux.py — with SumoLink on, closing Sumo on a Linux desktop with and without a system tray
(chrome/browser/ui/sumo_link/sumo_link_tray.h). Each desktop is a virtual one of its own (Xvfb, openbox, a private
D-Bus session): nothing appears on the user's screen, and no tray of theirs is asked. A tray, where a case has one,
is this script's own StatusNotifierWatcher (what KDE and GNOME's AppIndicator extension run).

  no tray:   1 closing the last window minimizes it: Sumo runs and its window stays in the task list
             2 the notice before that does not speak of a tray
             3 the last tab closed: Sumo ends, as with any browser
             4 the sign-in start: Sumo runs with its window minimized
  a tray:    5 closing the last window hides it and Sumo's icon is in the tray
             6 the sign-in start, with the tray up 6 seconds after Sumo: Sumo is in the tray, no window

Usage: verify-link-tray-linux.py <dir with sumo>   (PASS/FAIL lines, then "N failure(s)"; about a minute)
"""
import ctypes
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

FAKE_TRAY = r'''
import sys
from gi.repository import Gio, GLib
XML = """<node><interface name="org.kde.StatusNotifierWatcher">
<method name="RegisterStatusNotifierItem"><arg type="s" direction="in"/></method>
<method name="RegisterStatusNotifierHost"><arg type="s" direction="in"/></method>
<property name="RegisteredStatusNotifierItems" type="as" access="read"/>
<property name="IsStatusNotifierHostRegistered" type="b" access="read"/>
<property name="ProtocolVersion" type="i" access="read"/>
<signal name="StatusNotifierHostRegistered"/>
</interface></node>"""
def call(conn, sender, path, iface, method, args, inv):
    if method == "RegisterStatusNotifierItem":
        open(sys.argv[1], "a").write(args.unpack()[0] + "\n")
    inv.return_value(None)
def get(conn, sender, path, iface, name):
    return {"RegisteredStatusNotifierItems": GLib.Variant("as", []), "ProtocolVersion": GLib.Variant("i", 0),
            "IsStatusNotifierHostRegistered": GLib.Variant("b", True)}[name]
def bus(conn, name):
    conn.register_object("/StatusNotifierWatcher", Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0], call, get, None)
Gio.bus_own_name(Gio.BusType.SESSION, "org.kde.StatusNotifierWatcher", 0, bus, None, None)
GLib.MainLoop().run()
'''


class Desktop:
    """An X display with a window manager and a D-Bus session, and one Sumo on it."""

    def __init__(self, out, name, display):
        self.out, self.dir = out, tempfile.mkdtemp(prefix=f"sumo-tray-{name}-")
        self.profile, self.log = self.dir + "/profile", self.dir + "/sumo.log"
        self.items = self.dir + "/tray-items"
        self.programs = []
        self.display = f":{display}"      # a number of its own, never the user's :0
        self.start(["Xvfb", self.display, "-screen", "0", "1280x900x24", "-nolisten", "tcp"])
        if not wait_for(lambda: os.path.exists(f"/tmp/.X11-unix/X{display}"), 10):
            raise RuntimeError(f"no virtual display {self.display}")
        bus = self.start(["dbus-daemon", "--session", "--nofork", "--print-address"], stdout=subprocess.PIPE, text=True)
        self.env = {k: v for k, v in os.environ.items() if k not in ("WAYLAND_DISPLAY", "XDG_CURRENT_DESKTOP")}
        self.env.update(DISPLAY=self.display, DBUS_SESSION_BUS_ADDRESS=bus.stdout.readline().strip(),
                        SUMO_DIR=self.dir + "/assistant")
        self.start(["openbox"], env=self.env)
        self.sumo = None

    def start(self, args, **kw):
        kw.setdefault("stdout", subprocess.DEVNULL)
        p = subprocess.Popen(args, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, **kw)
        self.programs.append(p)
        return p

    def tray(self):
        self.start(["/usr/bin/python3", "-c", FAKE_TRAY, self.items], env=self.env)

    def in_tray(self):
        return os.path.exists(self.items)

    def run_sumo(self, *extra, notice=False):
        os.makedirs(self.profile)
        state = {"sumo": {"link": {"enabled": True, "tray_on_close": True, "tray_notice": notice}}}
        with open(self.profile + "/Local State", "w") as f:
            json.dump(state, f)
        os.makedirs(self.dir + "/autostart")
        self.sumo = self.start(
            [self.out + "/sumo", "--ozone-platform=x11", "--disable-gpu", "--mute-audio", "--password-store=basic",
             "--no-first-run", "--no-default-browser-check", "--sumo-force-link-tray", "--enable-logging",
             f"--log-file={self.log}", f"--sumo-link-test-run-key={self.dir}/autostart",
             f"--user-data-dir={self.profile}", *extra], cwd=self.out, env=self.env)

    def running(self):
        return self.sumo.poll() is None

    def x(self, *args):
        return subprocess.run(args, env=self.env, capture_output=True, text=True, timeout=10).stdout

    def windows(self):
        """{window: minimized} of the task list."""
        ids = re.findall(r"0x[0-9a-f]+", self.x("xprop", "-root", "_NET_CLIENT_LIST"))
        return {w: "_NET_WM_STATE_HIDDEN" in self.x("xprop", "-id", w, "_NET_WM_STATE") for w in ids}

    def close_window(self, window):
        """The window's own X: what a click on it, or Alt+F4, asks the window manager for."""
        x11 = ctypes.CDLL("libX11.so.6")
        x11.XOpenDisplay.restype = ctypes.c_void_p
        x11.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
        x11.XInternAtom.restype = x11.XDefaultRootWindow.restype = ctypes.c_ulong
        x11.XDefaultRootWindow.argtypes = x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
        x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
        x11.XSendEvent.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_long, ctypes.c_void_p]

        class Message(ctypes.Structure):
            _fields_ = [("type", ctypes.c_int), ("serial", ctypes.c_ulong), ("send_event", ctypes.c_int),
                        ("display", ctypes.c_void_p), ("window", ctypes.c_ulong), ("message_type", ctypes.c_ulong),
                        ("format", ctypes.c_int), ("data", ctypes.c_long * 5), ("pad", ctypes.c_long * 24)]
        d = x11.XOpenDisplay(self.display.encode())
        m = Message(type=33, window=int(window, 16), format=32,
                    message_type=x11.XInternAtom(d, b"_NET_CLOSE_WINDOW", 0))
        m.data[1] = 2
        x11.XSendEvent(d, x11.XDefaultRootWindow(d), 0, 0x180000, ctypes.byref(m))
        x11.XSync(d, 0)
        x11.XCloseDisplay(d)

    def said(self, text):
        try:
            with open(self.log, errors="replace") as f:
                return text in f.read()
        except FileNotFoundError:
            return False

    def end(self):
        for p in reversed(self.programs):
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except OSError:
                pass
            p.wait()
        # The assistant and sumo-link run in groups of their own; they name this case's folder.
        for pid in filter(str.isdigit, os.listdir("/proc")):
            try:
                with open(f"/proc/{pid}/cmdline", "rb") as f:
                    if self.dir.encode() in f.read() and int(pid) != os.getpid():
                        os.kill(int(pid), signal.SIGKILL)
            except OSError:
                pass
        shutil.rmtree(self.dir, ignore_errors=True)


def wait_for(fn, timeout):
    end = time.time() + timeout
    while not (value := fn()) and time.time() < end:
        time.sleep(0.5)
    return value


def first_window(d):
    window = next(iter(wait_for(d.windows, 40) or [None]))
    if not window:
        raise RuntimeError("no window")
    time.sleep(3)
    return window


def state(d):
    return f"running={d.running()} windows={d.windows()} icon in a tray={d.in_tray()}"


def case_close_no_tray(d):
    d.run_sumo("about:blank")
    window = first_window(d)
    d.close_window(window)
    ok = wait_for(lambda: d.windows().get(window) is True, 8)
    return [("1 no tray: closing Sumo minimizes its window", bool(ok) and d.running(), state(d))]


def case_notice_no_tray(d):
    d.run_sumo("about:blank", notice=True)
    window = first_window(d)
    d.close_window(window)
    shown = wait_for(lambda: d.said("sumo link tray: notice shown"), 8)
    return [("2 no tray: the notice says minimized, not tray", bool(shown) and d.said("notice shown (no tray)")
             and d.windows().get(window) is False, state(d))]


def case_last_tab_no_tray(d):
    import sumo_cdp
    d.run_sumo("--remote-debugging-port=0", "--remote-allow-origins=*", "about:blank")
    first_window(d)
    with open(d.profile + "/DevToolsActivePort") as f:
        port = int(f.readline())
    for t in sumo_cdp.targets(port):
        if t["type"] == "page":
            sumo_cdp.browser(port).call("Target.closeTarget", {"targetId": t["id"]})
    ended = wait_for(lambda: not d.running(), 20)
    return [("3 no tray: the last tab closed ends Sumo", bool(ended), state(d))]


def case_sign_in_no_tray(d):
    d.run_sumo("--no-startup-window", "--sumo-start-in-tray")
    ok = wait_for(lambda: d.windows() and all(d.windows().values()), 45)
    return [("4 no tray: the sign-in start leaves Sumo's window minimized", bool(ok) and d.running(), state(d))]


def case_close_tray(d):
    d.tray()
    d.run_sumo("about:blank")
    window = first_window(d)
    d.close_window(window)
    ok = wait_for(lambda: window not in d.windows() and d.in_tray(), 8)
    return [("5 a tray: closing Sumo hides it into the tray", bool(ok) and d.running(), state(d))]


def case_sign_in_late_tray(d):
    d.run_sumo("--no-startup-window", "--sumo-start-in-tray")
    time.sleep(6)
    d.tray()
    ok = wait_for(d.in_tray, 15)
    time.sleep(20)     # past the wait for a tray that never comes
    return [("6 a late tray: the sign-in start is in the tray, no window",
             bool(ok) and d.running() and not d.windows(), state(d))]


def run(out, case, display):
    d = None
    try:
        d = Desktop(out, case.__name__.removeprefix("case_").replace("_", "-"), display)
        return case(d)
    except Exception as e:  # noqa: BLE001 — any harness error is a failure with its reason
        return [(case.__name__, False, f"{type(e).__name__}: {e}")]
    finally:
        if d:
            d.end()


def private_display_folder():
    """Runs this script again where /tmp/.X11-unix is its own: under WSL the real one is read-only, and the user's
    display is in it."""
    if os.environ.get("SUMO_TRAY_CHECK"):
        return
    os.environ["SUMO_TRAY_CHECK"] = "1"
    os.execvp("unshare", [
        "unshare", "--map-root-user", "--mount", "sh", "-c",
        f'mount -t tmpfs tmpfs /tmp/.X11-unix && exec unshare --map-user={os.getuid()} --map-group={os.getgid()} "$@"',
        "sh", sys.executable, *sys.argv])


def main():
    private_display_folder()
    out = os.path.abspath(sys.argv[1])
    cases = [case_close_no_tray, case_notice_no_tray, case_last_tab_no_tray, case_sign_in_no_tray, case_close_tray,
             case_sign_in_late_tray]
    failures = 0
    with ThreadPoolExecutor(3) as pool:
        for results in pool.map(run, [out] * len(cases), cases, range(90, 90 + len(cases))):
            for name, ok, detail in results:
                print(f"{'PASS' if ok else 'FAIL'} {name}{'' if ok else ': ' + detail}", flush=True)
                failures += not ok
    print(f"{failures} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
