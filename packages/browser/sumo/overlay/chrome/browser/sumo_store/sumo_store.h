// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_STORE_SUMO_STORE_H_
#define CHROME_BROWSER_SUMO_STORE_SUMO_STORE_H_

#include <windows.applicationmodel.h>

// Sumo as a Microsoft Store (MSIX) package (research/release-plan.md section
// 9). The same browser runs packaged (the Store build) or not (tests, the
// staged and the agents' installs); these answer which, at run time.
namespace sumo_store {

// True when this process runs from an MSIX package.
bool IsPackaged();

enum class StartupTask {
  kOff,
  kOn,
  // Windows keeps it off: the user switched Sumo off in Task Manager or
  // Settings, or a policy did. Only they can switch it on again.
  kBlocked,
  // Not packaged, or Windows did not answer.
  kFailed,
};

// The package's startup task (AppxManifest.xml, TaskId "Sumo"): how a Store app
// starts with the computer, in place of the Run entry it may not write. Asks
// Windows to switch it on or off and says what came of it. Blocking.
StartupTask SetStartupTask(bool on);

// What Windows' answer to a request to switch the task on means.
StartupTask AnswerToEnable(
    ABI::Windows::ApplicationModel::StartupTaskState state);

}  // namespace sumo_store

#endif  // CHROME_BROWSER_SUMO_STORE_SUMO_STORE_H_
