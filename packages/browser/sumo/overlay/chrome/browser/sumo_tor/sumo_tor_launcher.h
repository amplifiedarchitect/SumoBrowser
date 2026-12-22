// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tor.exe behind every Sumo Tor window. One per browser process: the Tor
// Project's signed build, shipped in <exe dir>/SumoTor (scripts/fetch-tor.sh
// checks the signature at build time). Launched hidden (no console window), in
// a kill-on-close job and with Tor's __OwningControllerProcess, so it never
// outlives the browser; stopped when the last Tor window closes. Its log
// (stdout) gives the SOCKS and control ports and the bootstrap progress. The
// control port (loopback, cookie authentication) closes a site's circuits for
// "New Tor connection for this site". UI thread.

#ifndef CHROME_BROWSER_SUMO_TOR_SUMO_TOR_LAUNCHER_H_
#define CHROME_BROWSER_SUMO_TOR_SUMO_TOR_LAUNCHER_H_

#include <memory>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "base/process/process.h"
#include "base/task/sequenced_task_runner.h"
#include "base/threading/thread.h"
#include "base/timer/timer.h"
#include "build/build_config.h"
#include "chrome/browser/sumo_tor/sumo_tor_bridges.h"

#if BUILDFLAG(IS_WIN)
#include "base/win/scoped_handle.h"
#endif

namespace sumo_tor {

class SumoTorLauncher {
 public:
  enum class State {
    kOff,            // not running
    kStarting,       // launched, SOCKS port not known yet
    kBootstrapping,  // SOCKS port known, building circuits (progress < 100)
    kReady,          // bootstrapped 100%
    kFailed,         // could not start or exited; see error()
  };

  class Observer : public base::CheckedObserver {
   public:
    virtual void OnTorStateChanged() = 0;
  };

  static SumoTorLauncher* Get();

  SumoTorLauncher(const SumoTorLauncher&) = delete;
  SumoTorLauncher& operator=(const SumoTorLauncher&) = delete;

  // Starts tor unless it runs. `on_socks` runs once the SOCKS port is known
  // (true) or tor failed to start (false); at once if already known.
  void Start(base::OnceCallback<void(bool)> on_socks);
  // Stops tor (the last Tor window closed).
  void Stop();

  State state() const { return state_; }
  // Bootstrap progress, 0-100, and Tor's name for the current step
  // ("Loading relay descriptors").
  int progress() const { return progress_; }
  const std::string& progress_summary() const { return progress_summary_; }
  // The SOCKS port Tor windows use; 0 until known. Kept across restarts so an
  // open Tor window's fixed proxy stays valid.
  int socks_port() const { return socks_port_; }
  const std::string& error() const { return error_; }
  static const char* StateName(State state);

  // Closes the circuits of `site` (the SOCKS username Sumo's Tor connections
  // carry, see socks_connect_job.cc): its next connections get a new circuit
  // and exit. `done` gets false when tor is not ready or refused.
  void NewCircuitForSite(const std::string& site,
                         base::OnceCallback<void(bool)> done);

  void AddObserver(Observer* observer);
  void RemoveObserver(Observer* observer);

 private:
  friend class base::NoDestructor<SumoTorLauncher>;

  SumoTorLauncher();
  ~SumoTorLauncher();

  // Reader thread: launches tor, then reads its log until it exits. Reports
  // back to the UI thread through `launcher`.
  static void LaunchAndRead(int requested_port,
                            BridgeConfig bridges,
                            int generation,
                            scoped_refptr<base::SequencedTaskRunner> ui,
                            base::WeakPtr<SumoTorLauncher> launcher);
  // UI thread.
  void OnLaunched(int generation,
                  base::Process process,
#if BUILDFLAG(IS_WIN)
                  base::win::ScopedHandle job,
#endif
                  base::FilePath cookie_file);
  void OnLine(const std::string& line);
  void OnExited(int generation);
  void SetState(State state);
  void RunSocksCallbacks(bool ok);
  // Ends the running tor (if any) without reporting its exit.
  void KillTor();
  // Starting or connecting went wrong: kills tor, state kFailed.
  void Fail(const std::string& error);

  State state_ = State::kOff;
  int progress_ = 0;
  int socks_port_ = 0;
  int control_port_ = 0;
  base::FilePath cookie_file_;
  std::string progress_summary_;
  std::string error_;
  // Bumped on every launch, so a late exit of an old tor is ignored.
  int generation_ = 0;
  base::Process process_;
#if BUILDFLAG(IS_WIN)
  // Kill-on-close job holding tor.exe: closing it (or the browser exiting)
  // ends tor.
  base::win::ScopedHandle job_;
#endif
  std::unique_ptr<base::Thread> reader_;
  // Blocking control-port requests run here.
  std::unique_ptr<base::Thread> control_;
  base::OneShotTimer start_timeout_;
  std::vector<base::OnceCallback<void(bool)>> socks_callbacks_;
  base::ObserverList<Observer> observers_;
  base::WeakPtrFactory<SumoTorLauncher> weak_factory_{this};
};

}  // namespace sumo_tor

#endif  // CHROME_BROWSER_SUMO_TOR_SUMO_TOR_LAUNCHER_H_
