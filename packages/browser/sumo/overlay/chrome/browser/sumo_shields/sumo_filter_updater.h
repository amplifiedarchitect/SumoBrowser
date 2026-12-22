// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_SHIELDS_SUMO_FILTER_UPDATER_H_
#define CHROME_BROWSER_SUMO_SHIELDS_SUMO_FILTER_UPDATER_H_

#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback_forward.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "base/timer/timer.h"

class GURL;

namespace network {
class SimpleURLLoader;
}

namespace sumo_shields {

// Keeps Shields' filter lists current in the official build (sumo_update): a
// minute after start and then once a day it fetches manifest.json and its
// Ed25519 signature from amplifiedarchitect.com/sumo/filters/. When the signed
// manifest is newer than the lists on disk it downloads each list it names,
// gzipped, checks size and SHA-256, unpacks it, and swaps the set into
// FiltersDir() in one rename. Engines then rebuild from it
// (AdblockEngine::Initialize prefers it over the lists bundled with the build).
// Outside the official build it never runs.
class SumoFilterUpdater {
 public:
  class Observer : public base::CheckedObserver {
   public:
    // A verified new set of lists is in FiltersDir(). UI thread.
    virtual void OnFilterListsUpdated() = 0;
  };

  // The lists the updater accepts; any other name in a manifest is refused.
  static constexpr const char* kListNames[] = {
      "sumo_filters.txt", "sumo_scriptlets.txt", "sumo_resources.json"};

  static SumoFilterUpdater* GetInstance();

  // <user data dir>/SumoShields/filters (empty before there is a user data
  // dir). Holds the last verified set and its manifest.json.
  static base::FilePath FiltersDir();

  // True when `signature_b64` is a valid Ed25519 signature of `manifest` by
  // `public_key_b64` (both base64).
  static bool VerifySignature(std::string_view manifest,
                              std::string_view signature_b64,
                              std::string_view public_key_b64);

  SumoFilterUpdater(const SumoFilterUpdater&) = delete;
  SumoFilterUpdater& operator=(const SumoFilterUpdater&) = delete;

  // Starts the daily check once. Does nothing outside the official build.
  void Start();

  void AddObserver(Observer* observer);
  void RemoveObserver(Observer* observer);

 private:
  friend class base::NoDestructor<SumoFilterUpdater>;

  struct ListEntry {
    std::string name;    // on disk; the feed has it as `name`.gz
    std::string sha256;  // of the .gz, lowercase hex
    size_t size = 0;     // of the .gz
    size_t unpacked_size = 0;
  };

  SumoFilterUpdater();
  ~SumoFilterUpdater();

  static bool InstallLists(base::FilePath dir,
                           std::string manifest,
                           std::vector<ListEntry> lists,
                           std::vector<std::string> bodies);

  void Check();
  void OnStoredVersion(std::string stored_version);
  void Fetch(const GURL& url,
             size_t max_size,
             base::OnceCallback<void(std::optional<std::string>)> done);
  void OnManifest(std::optional<std::string> manifest);
  void OnSignature(std::optional<std::string> signature);
  void FetchNextList();
  void OnList(std::optional<std::string> body);
  void OnInstalled(bool ok);
  void Finish();

  bool started_ = false;
  bool checking_ = false;
  base::RepeatingTimer daily_;
  base::OneShotTimer first_;
  std::unique_ptr<network::SimpleURLLoader> loader_;

  std::string stored_version_;
  std::string manifest_;
  std::string version_;
  std::vector<ListEntry> lists_;
  std::vector<std::string> bodies_;

  base::ObserverList<Observer> observers_;
  base::WeakPtrFactory<SumoFilterUpdater> weak_factory_{this};
};

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_SUMO_FILTER_UPDATER_H_
