# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# popup-watch.ps1 — report console windows that APPEAR during a test.
# Lists visible top-level windows of class ConsoleWindowClass (conhost) or
# CASCADIA_HOSTING_WINDOW_CLASS (Windows Terminal) that were not there at start,
# polling every 150 ms for -Seconds. Prints one line per new window:
#   POPUP <process> pid=<pid> title=<title>
# and "NONE" if nothing appeared. -List just prints the current ones.
param([int]$Seconds = 30, [switch]$List)
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class PopupWin {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static List<string> Consoles() {
    var r = new List<string>();
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      var cls = c.ToString();
      if (cls != "ConsoleWindowClass" && cls != "CASCADIA_HOSTING_WINDOW_CLASS") return true;
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      uint pid; GetWindowThreadProcessId(h, out pid);
      r.Add(h.ToInt64() + "|" + pid + "|" + t.ToString());
      return true;
    }, IntPtr.Zero);
    return r;
  }
}
"@
function Describe($entry) {
  $h, $procId, $title = $entry -split '\|', 3
  $name = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName
  "pid=$procId process=$name title=$title"
}
if ($List) { [PopupWin]::Consoles() | ForEach-Object { "OPEN " + (Describe $_) }; exit 0 }
$base = @{}; [PopupWin]::Consoles() | ForEach-Object { $base[($_ -split '\|')[0]] = 1 }
$seen = @{}
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  foreach ($e in [PopupWin]::Consoles()) {
    $h = ($e -split '\|')[0]
    if (-not $base.ContainsKey($h) -and -not $seen.ContainsKey($h)) { $seen[$h] = 1; "POPUP " + (Describe $e) }
  }
  Start-Sleep -Milliseconds 150
}
if ($seen.Count -eq 0) { "NONE" }
