// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_SYNC_SUMO_SYNC_NOTIFIER_H_
#define CHROME_BROWSER_SUMO_SYNC_SUMO_SYNC_NOTIFIER_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string>

#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "components/keyed_service/core/keyed_service.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/sync/service/sync_service.h"
#include "components/sync/service/sync_service_observer.h"

class PrefService;

namespace network {
class SharedURLLoaderFactory;
class SimpleURLLoader;
}  // namespace network

namespace syncer {
class DeviceInfoSyncService;
}  // namespace syncer

namespace sumo_sync {

// Wakes this profile's sync as soon as another device of its chain commits,
// so a change shows up in seconds rather than at Chromium's next poll: a long
// poll on sumo-link's /v2/notify. Runs
// while sync has started on a chain and SumoLink publishes a sync port; when
// that port changes, it restarts the engine so sync follows it. Refused with
// 403 (another device ran "Remove and reset encryption"), it takes the new
// chain's seed from sumo-link's sync-handoff and moves this profile to it.
class SumoSyncNotifier : public KeyedService,
                         public syncer::SyncServiceObserver {
 public:
  SumoSyncNotifier(
      syncer::SyncService* sync_service,
      syncer::DeviceInfoSyncService* device_info_service,
      PrefService* local_state,
      scoped_refptr<network::SharedURLLoaderFactory> url_loader_factory);
  SumoSyncNotifier(const SumoSyncNotifier&) = delete;
  SumoSyncNotifier& operator=(const SumoSyncNotifier&) = delete;
  ~SumoSyncNotifier() override;

  // KeyedService:
  void Shutdown() override;

  // syncer::SyncServiceObserver:
  void OnStateChanged(syncer::SyncService* sync) override;
  void OnSyncShutdown(syncer::SyncService* sync) override;

 private:
  void OnSyncPortChanged();
  // Starts or stops the poll to match sync's state.
  void Update();
  void Poll();
  void OnPollDone(std::optional<std::string> body);
  void RetryLater();
  // sumo-link refused this profile's chain: after "Remove and reset
  // encryption" elsewhere it hands over the new chain's seed.
  void FetchHandoff();
  void OnHandoff(std::optional<std::string> body);
  void Stop();

  raw_ptr<syncer::SyncService> sync_service_;
  raw_ptr<syncer::DeviceInfoSyncService> device_info_service_;
  raw_ptr<PrefService> local_state_;
  scoped_refptr<network::SharedURLLoaderFactory> url_loader_factory_;
  PrefChangeRegistrar local_state_registrar_;
  base::ScopedObservation<syncer::SyncService, syncer::SyncServiceObserver>
      sync_observation_{this};

  bool polling_ = false;
  std::unique_ptr<network::SimpleURLLoader> loader_;
  std::unique_ptr<network::SimpleURLLoader> handoff_loader_;
  base::OneShotTimer retry_timer_;
  base::TimeDelta backoff_;
  // The server's change counter last seen; none before the first answer.
  std::optional<int64_t> seq_;

  base::WeakPtrFactory<SumoSyncNotifier> weak_factory_{this};
};

}  // namespace sumo_sync

#endif  // CHROME_BROWSER_SUMO_SYNC_SUMO_SYNC_NOTIFIER_H_
