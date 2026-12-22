# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# audio-sessions.ps1: did a process really make a sound? Watches the audio sessions of the default playback device
# for -Seconds and reports each burst of sound from a process whose executable lies under -PathPrefix (the test
# build's folder, so the user's own Sumo and other apps never count), and from Windows' System Sounds session (a sound
# played with SND_SYSTEM, as Sumo's notification sound is, joins that shared session, which names no process). A
# burst starts when the session's peak level rises above a small threshold after at least 300 ms of quiet.
#
# Output, one line each:  BURST src=<pid N|system> at_ms=<ms> peak=<0..1> heard=<yes|no> (<why>)   then   BURSTS <n>
# The level is measured before the mixer's volume and mute, so each burst also says whether it can be heard: its
# channel in the volume mixer (the System Sounds channel was muted, so the ding was measured, not heard)
# and the device's own volume and mute.
# Read-only: it only reads levels, it plays and changes nothing.
param(
  [int]$Seconds = 15,
  [Parameter(Mandatory)] [string]$PathPrefix
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class SumoMMDeviceEnumerator {}

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISumoMMDeviceEnumerator {
  void EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
  void GetDefaultAudioEndpoint(int dataFlow, int role, out ISumoMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISumoMMDevice {
  void Activate(ref Guid iid, int clsCtx, IntPtr activationParams,
                [MarshalAs(UnmanagedType.IUnknown)] out object iface);
}

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISumoAudioSessionManager2 {
  void GetAudioSessionControl(IntPtr guid, int flags, out IntPtr control);
  void GetSimpleAudioVolume(IntPtr guid, int flags, out IntPtr volume);
  void GetSessionEnumerator(out ISumoAudioSessionEnumerator sessions);
}

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISumoAudioSessionEnumerator {
  void GetCount(out int count);
  void GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
}

// IAudioSessionControl2: the IAudioSessionControl methods first, in vtable order.
[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISumoAudioSessionControl2 {
  void GetState(out int state);
  void GetDisplayName(out IntPtr name);
  void SetDisplayName(IntPtr name, IntPtr context);
  void GetIconPath(out IntPtr path);
  void SetIconPath(IntPtr path, IntPtr context);
  void GetGroupingParam(out Guid grouping);
  void SetGroupingParam(ref Guid grouping, IntPtr context);
  void RegisterAudioSessionNotification(IntPtr client);
  void UnregisterAudioSessionNotification(IntPtr client);
  void GetSessionIdentifier(out IntPtr id);
  void GetSessionInstanceIdentifier(out IntPtr id);
  void GetProcessId(out uint pid);
  [PreserveSig] int IsSystemSoundsSession();  // S_OK (0): the System Sounds session
}

[ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISumoAudioMeterInformation {
  void GetPeakValue(out float peak);
}

[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISumoSimpleAudioVolume {
  void SetMasterVolume(float level, ref Guid context);
  void GetMasterVolume(out float level);
  void SetMute(bool mute, ref Guid context);
  void GetMute(out bool mute);
}

[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISumoEndpointVolume {
  void RegisterControlChangeNotify(IntPtr n);
  void UnregisterControlChangeNotify(IntPtr n);
  void GetChannelCount(out int count);
  void SetMasterVolumeLevel(float level, ref Guid context);
  void SetMasterVolumeLevelScalar(float level, ref Guid context);
  void GetMasterVolumeLevel(out float level);
  void GetMasterVolumeLevelScalar(out float level);
  void SetChannelVolumeLevel(int channel, float level, ref Guid context);
  void SetChannelVolumeLevelScalar(int channel, float level, ref Guid context);
  void GetChannelVolumeLevel(int channel, out float level);
  void GetChannelVolumeLevelScalar(int channel, out float level);
  void SetMute(bool mute, ref Guid context);
  void GetMute(out bool mute);
}

public static class SumoAudioWatch {
  const float Threshold = 0.0005f;  // silence reads 0; the notification sound peaked at 0.004 here
  const long QuietMs = 300;

  static bool Matches(uint pid, string prefix, Dictionary<uint, bool> cache) {
    bool ok;
    if (cache.TryGetValue(pid, out ok)) return ok;
    ok = false;
    try {
      string path = Process.GetProcessById((int)pid).MainModule.FileName;
      ok = path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
    } catch (Exception) {}
    cache[pid] = ok;
    return ok;
  }

  public static int Run(int seconds, string prefix) {
    var enumerator = (ISumoMMDeviceEnumerator)new SumoMMDeviceEnumerator();
    ISumoMMDevice device;
    enumerator.GetDefaultAudioEndpoint(0 /* eRender */, 1 /* eMultimedia */, out device);
    Guid iid = typeof(ISumoAudioSessionManager2).GUID;
    object manager;
    device.Activate(ref iid, 23 /* CLSCTX_ALL */, IntPtr.Zero, out manager);
    var sessions = (ISumoAudioSessionManager2)manager;
    Guid evIid = typeof(ISumoEndpointVolume).GUID;
    object endpointObj;
    device.Activate(ref evIid, 23, IntPtr.Zero, out endpointObj);
    var endpoint = (ISumoEndpointVolume)endpointObj;

    var cache = new Dictionary<uint, bool>();
    var lastLoud = new Dictionary<string, long>();
    int bursts = 0;
    var clock = Stopwatch.StartNew();
    while (clock.ElapsedMilliseconds < seconds * 1000L) {
      ISumoAudioSessionEnumerator list;
      sessions.GetSessionEnumerator(out list);
      int count;
      list.GetCount(out count);
      for (int i = 0; i < count; i++) {
        object session;
        list.GetSession(i, out session);
        var control = (ISumoAudioSessionControl2)session;
        string source;
        if (control.IsSystemSoundsSession() == 0) {
          source = "system";
        } else {
          uint pid;
          control.GetProcessId(out pid);
          if (pid == 0 || !Matches(pid, prefix, cache)) continue;
          source = "pid " + pid;
        }
        float peak;
        ((ISumoAudioMeterInformation)session).GetPeakValue(out peak);
        if (peak < Threshold) continue;
        long now = clock.ElapsedMilliseconds;
        long last;
        if (!lastLoud.TryGetValue(source, out last) || now - last > QuietMs) {
          bursts++;
          float volume, deviceVolume;
          bool muted, deviceMuted;
          ((ISumoSimpleAudioVolume)session).GetMasterVolume(out volume);
          ((ISumoSimpleAudioVolume)session).GetMute(out muted);
          endpoint.GetMasterVolumeLevelScalar(out deviceVolume);
          endpoint.GetMute(out deviceMuted);
          var why = new List<string>();
          if (muted) why.Add((source == "system" ? "the System Sounds" : "its") + " channel is muted in the volume mixer");
          else if (volume < 0.01f) why.Add("its channel's volume is 0 in the volume mixer");
          if (deviceMuted) why.Add("the speakers are muted");
          else if (deviceVolume < 0.01f) why.Add("the speakers' volume is 0");
          Console.WriteLine(string.Format("BURST src={0} at_ms={1} peak={2:0.000} heard={3} (channel {4:0.00}{5}, speakers {6:0.00}{7}{8})",
              source, now, peak, why.Count == 0 ? "yes" : "no", volume, muted ? " muted" : "", deviceVolume,
              deviceMuted ? " muted" : "", why.Count == 0 ? "" : ": " + string.Join("; ", why)));
        }
        lastLoud[source] = now;
      }
      Thread.Sleep(15);
    }
    Console.WriteLine("BURSTS " + bursts);
    return bursts;
  }
}
'@
[void][SumoAudioWatch]::Run($Seconds, $PathPrefix)
