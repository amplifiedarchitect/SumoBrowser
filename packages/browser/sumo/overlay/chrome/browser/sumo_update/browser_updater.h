// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_UPDATE_BROWSER_UPDATER_H_
#define CHROME_BROWSER_SUMO_UPDATE_BROWSER_UPDATER_H_

#include <memory>
#include <optional>
#include <string>

#include "base/files/file_path.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "base/timer/timer.h"
#include "chrome/browser/sumo_update/browser_update_policy.h"

namespace network {
class SimpleURLLoader;
}

namespace sumo_update {

// Sumo's own updates on Windows. It looks for one at start and every hour, and says so in the
// toolbar (sumo_update_button.h). Nothing is downloaded until the user presses "Update now" on
// the About page. The download belongs to the browser, not to that page: closing the page or
// its window changes nothing. UI thread only.
class BrowserUpdater {
 public:
  enum class State {
    kIdle,
    kChecking,
    kUpToDate,
    kAvailable,
    kDownloading,
    kInstalling,
    kReady,  // Installed beside the running Sumo; a restart brings it.
    kFailed,
  };

  enum class Error { kNone, kCheck, kDownload, kSignature, kInstall };

  class Observer : public base::CheckedObserver {
   public:
    virtual void OnBrowserUpdaterChanged() = 0;
  };

  static BrowserUpdater& GetInstance();

  BrowserUpdater(const BrowserUpdater&) = delete;
  BrowserUpdater& operator=(const BrowserUpdater&) = delete;

  // Starts the hourly check. Does nothing in a build from the source, in the Microsoft Store's
  // package (only the Store updates it) and with --disable-updates.
  void Start();
  void Stop();
  bool enabled() const { return enabled_; }

  // Looks for an update, unless one is already on its way or waiting for a restart.
  void Check();
  // "Update now", and "Try again" after a download or an install that failed.
  void DownloadAndInstall();

  State state() const { return state_; }
  Error error() const { return error_; }
  // Of the download, 0 to 100.
  int progress() const { return progress_; }
  // The update on offer; stays known while a later check runs.
  const std::optional<BrowserUpdate>& update() const { return update_; }

  void AddObserver(Observer* observer);
  void RemoveObserver(Observer* observer);

 private:
  friend class base::NoDestructor<BrowserUpdater>;

  BrowserUpdater();
  ~BrowserUpdater();

  void SetState(State state, Error error = Error::kNone);
  void OnPendingRestartChecked(bool pending);
  void OnFeed(std::optional<std::string> xml);
  void OnFolder(base::FilePath folder);
  void OnProgress(uint64_t done);
  void OnDownloaded(base::FilePath path);
  void OnInstalled(Error error);

  bool enabled_ = false;
  State state_ = State::kIdle;
  Error error_ = Error::kNone;
  int progress_ = 0;
  std::optional<BrowserUpdate> update_;
  std::unique_ptr<network::SimpleURLLoader> loader_;
  base::FilePath folder_;
  base::RepeatingTimer timer_;
  base::ObserverList<Observer> observers_;
  base::WeakPtrFactory<BrowserUpdater> weak_factory_{this};
};

}  // namespace sumo_update

#endif  // CHROME_BROWSER_SUMO_UPDATE_BROWSER_UPDATER_H_
