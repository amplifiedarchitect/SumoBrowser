# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# hidden-desktop.ps1 — run a test browser on a separate, invisible Windows desktop and
# screenshot its real windows (toolbar, bubbles), which headless mode cannot render.
# Nothing appears on the user's desktop: no window, no taskbar button, no focus change.
#
#   -Action launch -Exe <path> -ArgList <args>   start it on desktop -Desktop; prints the PID
#   -Action shot -OutDir <dir> -ProcName sumo    PNG of every visible window there (PrintWindow)
#   -Action click -X <x> -Y <y> [-Hwnd <h>]      left click at window-relative x,y (posted)
#   -Action type -Text <text> [-Enter] [-Hwnd <h>]  type into the focused field (posted characters)
#   -Action list                                 visible windows: hwnd, class, title, rect
#   -Action close [-Hwnd <h>]                    close a window as Alt+F4 or its X does (posted WM_CLOSE)
#   -Action press -Hwnd <h> -Text <label>        press the window's native button with that label (posted BM_CLICK;
#                                                a posted click on the dialog misses a native child button)
# The desktop lives while a process runs on it; stop the browser (CDP Browser.close) to end it.
param(
  [Parameter(Mandatory)] [ValidateSet('launch', 'shot', 'click', 'type', 'list', 'close', 'press')] [string]$Action,
  [string]$Desktop = 'SumoShots',
  [string]$Exe,
  [string]$ArgList = '',
  [string]$OutDir,
  [string]$ProcName = 'sumo',
  [int]$X = 0,
  [int]$Y = 0,
  [long]$Hwnd = 0,
  [string]$Text = '',
  [switch]$Enter
)
$ErrorActionPreference = 'Stop'

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class HiddenDesktop {
  const uint GENERIC_ALL = 0x10000000;
  const uint DESKTOP_ACCESS = 0x01FF;  // all desktop rights
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateDesktop(string name, IntPtr dev, IntPtr mode, int flags, uint access, IntPtr sa);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr OpenDesktop(string name, int flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr h);
  [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr h, EnumWindowsProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumWindowsProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref PT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int X; public int Y; }
  [DllImport("user32.dll")] static extern int WaitForInputIdle(IntPtr h, int ms);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcess(string app, string cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags,
                                   IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);

  public static int Launch(string desktop, string exe, string args) {
    IntPtr d = CreateDesktop(desktop, IntPtr.Zero, IntPtr.Zero, 0, GENERIC_ALL, IntPtr.Zero);
    if (d == IntPtr.Zero) throw new Exception("CreateDesktop failed: " + Marshal.GetLastWin32Error());
    var si = new STARTUPINFO();
    si.cb = Marshal.SizeOf(si);
    si.lpDesktop = "WinSta0\\" + desktop;
    PROCESS_INFORMATION pi;
    string cmd = "\"" + exe + "\" " + args;
    if (!CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero,
                       System.IO.Path.GetDirectoryName(exe), ref si, out pi))
      throw new Exception("CreateProcess failed: " + Marshal.GetLastWin32Error());
    // Keep our desktop handle until the process has attached to the desktop (its
    // first window); closing it earlier destroys the desktop and the process exits.
    WaitForInputIdle(pi.hProcess, 15000);
    Thread.Sleep(3000);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    CloseDesktop(d);
    return pi.dwProcessId;  // the desktop stays while the process runs on it
  }

  // Runs `work` on a thread attached to the hidden desktop (window calls are desktop-scoped).
  static T OnDesktop<T>(string desktop, Func<IntPtr, T> work) {
    T result = default(T); Exception error = null;
    var t = new Thread(() => {
      IntPtr d = OpenDesktop(desktop, 0, false, DESKTOP_ACCESS);
      if (d == IntPtr.Zero) { error = new Exception("OpenDesktop failed: " + Marshal.GetLastWin32Error()); return; }
      try {
        if (!SetThreadDesktop(d)) throw new Exception("SetThreadDesktop failed: " + Marshal.GetLastWin32Error());
        result = work(d);
      } catch (Exception e) { error = e; } finally { CloseDesktop(d); }
    });
    t.Start(); t.Join();
    if (error != null) throw error;
    return result;
  }

  static HashSet<int> Pids(string procName) {
    var set = new HashSet<int>();
    foreach (var p in Process.GetProcessesByName(procName)) set.Add(p.Id);
    return set;
  }

  public static List<string> List(string desktop, string procName) {
    var pids = Pids(procName);
    return OnDesktop(desktop, d => {
      var lines = new List<string>();
      EnumDesktopWindows(d, (h, l) => {
        int pid; GetWindowThreadProcessId(h, out pid);
        if (!IsWindowVisible(h) || !pids.Contains(pid)) return true;
        RECT r; GetWindowRect(h, out r);
        var cls = new StringBuilder(256); GetClassName(h, cls, 256);
        var title = new StringBuilder(512); GetWindowText(h, title, 512);
        lines.Add(string.Format("{0}\t{1}\t{2},{3},{4},{5}\t{6}", h.ToInt64(), cls, r.Left, r.Top,
                                r.Right - r.Left, r.Bottom - r.Top, title));
        return true;
      }, IntPtr.Zero);
      return lines;
    });
  }

  public static List<string> Shot(string desktop, string procName, string outDir) {
    var pids = Pids(procName);
    return OnDesktop(desktop, d => {
      var files = new List<string>();
      int n = 0;
      EnumDesktopWindows(d, (h, l) => {
        int pid; GetWindowThreadProcessId(h, out pid);
        if (!IsWindowVisible(h) || !pids.Contains(pid)) return true;
        RECT r; GetWindowRect(h, out r);
        int w = r.Right - r.Left, ht = r.Bottom - r.Top;
        if (w < 8 || ht < 8) return true;
        using (var bmp = new Bitmap(w, ht, PixelFormat.Format32bppArgb))
        using (var g = Graphics.FromImage(bmp)) {
          IntPtr hdc = g.GetHdc();
          PrintWindow(h, hdc, 2 /* PW_RENDERFULLCONTENT */);
          g.ReleaseHdc(hdc);
          string f = System.IO.Path.Combine(outDir, string.Format("win{0}-{1}x{2}-at{3}_{4}.png", n++, w, ht, r.Left, r.Top));
          bmp.Save(f, ImageFormat.Png);
          files.Add(f + "\t" + h.ToInt64());
        }
        return true;
      }, IntPtr.Zero);
      return files;
    });
  }

  public static bool Type(string desktop, long hwnd, string text, bool enter) {
    return OnDesktop(desktop, d => {
      IntPtr h = new IntPtr(hwnd);
      bool ok = true;
      foreach (char c in text) {
        ok &= PostMessage(h, 0x0102 /* WM_CHAR */, new IntPtr(c), new IntPtr(1));
        Thread.Sleep(15);
      }
      if (enter) {
        PostMessage(h, 0x0100 /* WM_KEYDOWN */, new IntPtr(0x0D), new IntPtr(0x001C0001));
        Thread.Sleep(30);
        ok &= PostMessage(h, 0x0101 /* WM_KEYUP */, new IntPtr(0x0D), new IntPtr(unchecked((int)0xC01C0001)));
      }
      return ok;
    });
  }

  public static bool Close(string desktop, long hwnd) {
    return OnDesktop(desktop, d => PostMessage(new IntPtr(hwnd), 0x0010 /* WM_CLOSE */, IntPtr.Zero, IntPtr.Zero));
  }

  public static bool Press(string desktop, long hwnd, string label) {
    return OnDesktop(desktop, d => {
      IntPtr found = IntPtr.Zero;
      EnumChildWindows(new IntPtr(hwnd), (c, l) => {
        var cls = new StringBuilder(64); var txt = new StringBuilder(256);
        GetClassName(c, cls, 64); GetWindowText(c, txt, 256);
        if (cls.ToString() == "Button" && IsWindowVisible(c) && txt.ToString().Replace("&", "") == label) { found = c; return false; }
        return true;
      }, IntPtr.Zero);
      if (found == IntPtr.Zero) { Console.Error.WriteLine("press: no visible button '" + label + "'"); return false; }
      return PostMessage(found, 0x00F5 /* BM_CLICK */, IntPtr.Zero, IntPtr.Zero);
    });
  }

  public static bool Click(string desktop, long hwnd, int x, int y) {
    return OnDesktop(desktop, d => {
      IntPtr h = new IntPtr(hwnd);
      IntPtr pos = new IntPtr((y << 16) | (x & 0xFFFF));
      // A real click goes through Windows' routing before the button messages: the hit test picks the window
      // (HTTRANSPARENT or HTNOWHERE: the click goes past it), then WM_MOUSEACTIVATE (MA_ACTIVATEANDEAT or
      // MA_NOACTIVATEANDEAT: the click is thrown away). Asked here the same way, so a window that would lose a
      // real click fails the test instead of passing on posted messages (a popup that could not be
      // activated ate every real click while the posted ones worked).
      PT sp = new PT { X = x, Y = y };
      ClientToScreen(h, ref sp);
      int hit = (int)(long)SendMessage(h, 0x0084 /* WM_NCHITTEST */, IntPtr.Zero,
                                       new IntPtr((sp.Y << 16) | (sp.X & 0xFFFF)));
      if (hit == -1 || hit == 0) {
        Console.Error.WriteLine("click: the hit test answers " + hit + ": a real click goes past this window");
        return false;
      }
      int ma = (int)(long)SendMessage(h, 0x0021 /* WM_MOUSEACTIVATE */, GetAncestor(h, 2 /* GA_ROOT */),
                                      new IntPtr((0x0201 << 16) | (hit & 0xFFFF)));
      if (ma == 2 || ma == 4) {
        Console.Error.WriteLine("click: WM_MOUSEACTIVATE answers " + ma + ": the window throws a real click away");
        return false;
      }
      PostMessage(h, 0x0200 /* WM_MOUSEMOVE */, IntPtr.Zero, pos);
      PostMessage(h, 0x0201 /* WM_LBUTTONDOWN */, new IntPtr(1), pos);
      Thread.Sleep(60);
      return PostMessage(h, 0x0202 /* WM_LBUTTONUP */, IntPtr.Zero, pos);
    });
  }
}
'@

switch ($Action) {
  'launch' { [HiddenDesktop]::Launch($Desktop, $Exe, $ArgList) }
  'list' { [HiddenDesktop]::List($Desktop, $ProcName) }
  'shot' {
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
    [HiddenDesktop]::Shot($Desktop, $ProcName, $OutDir)
  }
  'press' { if (-not [HiddenDesktop]::Press($Desktop, $Hwnd, $Text)) { exit 1 } }
  'click' {
    if ($Hwnd -eq 0) {
      $main = [HiddenDesktop]::List($Desktop, $ProcName) | Where-Object { $_ -match "`tChrome_WidgetWin_1`t" } |
        Sort-Object { [int](($_ -split "`t")[2] -split ',')[2] } -Descending | Select-Object -First 1
      $Hwnd = [long](($main -split "`t")[0])
    }
    [HiddenDesktop]::Click($Desktop, $Hwnd, $X, $Y)
  }
  'type' {
    if ($Hwnd -eq 0) {
      $main = [HiddenDesktop]::List($Desktop, $ProcName) | Where-Object { $_ -match "`tChrome_WidgetWin_1`t" } |
        Sort-Object { [int](($_ -split "`t")[2] -split ',')[2] } -Descending | Select-Object -First 1
      $Hwnd = [long](($main -split "`t")[0])
    }
    [HiddenDesktop]::Type($Desktop, $Hwnd, $Text, [bool]$Enter)
  }
  'close' {
    if ($Hwnd -eq 0) {
      $main = [HiddenDesktop]::List($Desktop, $ProcName) | Where-Object { $_ -match "`tChrome_WidgetWin_1`t" } |
        Sort-Object { [int](($_ -split "`t")[2] -split ',')[2] } -Descending | Select-Object -First 1
      if (-not $main) { throw 'close: no window' }
      $Hwnd = [long](($main -split "`t")[0])
    }
    [HiddenDesktop]::Close($Desktop, $Hwnd)
  }
}
