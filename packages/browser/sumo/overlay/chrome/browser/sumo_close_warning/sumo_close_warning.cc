// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_close_warning/sumo_close_warning.h"

#include "base/check_op.h"
#include "base/command_line.h"
#include "components/pref_registry/pref_registry_syncable.h"

namespace sumo_close_warning {

namespace {
// Windows are closed on the UI thread only.
int g_skip_depth = 0;
}  // namespace

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterBooleanPref(kEnabledPref, true);
}

bool IsAutomationLaunch() {
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  for (const char* name : {"remote-debugging-port", "remote-debugging-pipe",
                           "headless", "enable-automation", "test-type"}) {
    if (command_line.HasSwitch(name)) {
      return true;
    }
  }
  return false;
}

ScopedSkip::ScopedSkip() {
  ++g_skip_depth;
}

ScopedSkip::~ScopedSkip() {
  CHECK_GT(g_skip_depth, 0);
  --g_skip_depth;
}

// static
bool ScopedSkip::IsActive() {
  return g_skip_depth > 0;
}

}  // namespace sumo_close_warning
