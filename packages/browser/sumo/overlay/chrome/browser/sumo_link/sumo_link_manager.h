// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_LINK_SUMO_LINK_MANAGER_H_
#define CHROME_BROWSER_SUMO_LINK_SUMO_LINK_MANAGER_H_

#include <memory>
#include <optional>
#include <string>

#include "base/files/file_path.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"
#include "build/build_config.h"
#include "components/prefs/pref_change_registrar.h"

namespace network {
class SimpleURLLoader;
}

#if BUILDFLAG(IS_WIN)
namespace sumo_store {
enum class StartupTask;
}
#endif

namespace sumo_link {

// What sumo-link's control.json says (its control API).
struct ControlInfo {
  int port = 0;
  std::string token;
  int sync_port = 0;
  int pid = 0;
};

// Parses control.json; nullopt unless it has a port, a token and a pid.
std::optional<ControlInfo> ParseControlInfo(const std::string& json);

// Process-wide: follows the Local State switch sumo.link.enabled.
//  - On: starts sumo-link (no window; it stops when this browser is gone) and
//    publishes the control port and token as Local State prefs for the
//    settings page.
//  - Off: POST /control/shutdown, removes the prefs.
// It also keeps the login entry that starts Sumo itself into the system tray
// (kStartAtLoginPref): written at every start while it applies, so an update's
// new install folder is used, and removed when it doesn't. In the Microsoft
// Store package that entry is the package's startup task.
class SumoLinkManager {
 public:
  static SumoLinkManager* GetInstance();

  SumoLinkManager(const SumoLinkManager&) = delete;
  SumoLinkManager& operator=(const SumoLinkManager&) = delete;

  // Called once after the browser started.
  void Start();

 private:
  friend class base::NoDestructor<SumoLinkManager>;
  SumoLinkManager();
  ~SumoLinkManager();

  void Apply();
  void ApplyLoginEntry();
#if BUILDFLAG(IS_WIN)
  void OnStartupTask(sumo_store::StartupTask task);
#endif
  void OnStarted(uint64_t generation, std::optional<ControlInfo> info);
  void OnStopInfo(uint64_t generation, std::optional<ControlInfo> info);
  void OnShutdownSent(std::optional<std::string> response);
  void Publish(const ControlInfo* info);

  bool started_ = false;
  uint64_t generation_ = 0;  // each Apply: a late reply for an older one is dropped
#if BUILDFLAG(IS_WIN)
  std::wstring run_key_;     // HKCU path of the login entry
  std::wstring login_name_;  // its value there
#else
  base::FilePath run_key_;   // the folder of the login entry (XDG autostart,
                             // LaunchAgents)
  std::string login_name_;   // its file there
#endif
  // The helper's starts and stops, one after the other: only a helper that has
  // started can be told to stop.
  scoped_refptr<base::SequencedTaskRunner> helper_runner_;
  // The entry's writes and removals, in the order the settings changed.
  scoped_refptr<base::SequencedTaskRunner> login_runner_;
  PrefChangeRegistrar registrar_;
  PrefChangeRegistrar login_registrar_;
  std::unique_ptr<network::SimpleURLLoader> shutdown_loader_;
  base::WeakPtrFactory<SumoLinkManager> weak_factory_{this};
};

}  // namespace sumo_link

#endif  // CHROME_BROWSER_SUMO_LINK_SUMO_LINK_MANAGER_H_
