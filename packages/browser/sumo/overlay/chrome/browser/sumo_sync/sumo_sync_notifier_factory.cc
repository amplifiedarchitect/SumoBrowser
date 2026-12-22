// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_sync/sumo_sync_notifier_factory.h"

#include "chrome/browser/browser_process.h"
#include "chrome/browser/net/system_network_context_manager.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_sync/sumo_sync_notifier.h"
#include "chrome/browser/sync/device_info_sync_service_factory.h"
#include "chrome/browser/sync/sync_service_factory.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"

namespace sumo_sync {

// static
SumoSyncNotifier* SumoSyncNotifierFactory::GetForProfile(Profile* profile) {
  return static_cast<SumoSyncNotifier*>(
      GetInstance()->GetServiceForBrowserContext(profile, /*create=*/true));
}

// static
SumoSyncNotifierFactory* SumoSyncNotifierFactory::GetInstance() {
  static base::NoDestructor<SumoSyncNotifierFactory> instance;
  return instance.get();
}

SumoSyncNotifierFactory::SumoSyncNotifierFactory()
    : ProfileKeyedServiceFactory(
          "SumoSyncNotifier",
          // Sync runs only in regular profiles.
          ProfileSelections::Builder()
              .WithRegular(ProfileSelection::kOriginalOnly)
              .WithGuest(ProfileSelection::kNone)
              .WithSystem(ProfileSelection::kNone)
              .WithAshInternals(ProfileSelection::kNone)
              .Build()) {
  DependsOn(SyncServiceFactory::GetInstance());
  DependsOn(DeviceInfoSyncServiceFactory::GetInstance());
}

SumoSyncNotifierFactory::~SumoSyncNotifierFactory() = default;

std::unique_ptr<KeyedService>
SumoSyncNotifierFactory::BuildServiceInstanceForBrowserContext(
    content::BrowserContext* context) const {
  Profile* profile = Profile::FromBrowserContext(context);
  if (!SyncServiceFactory::IsSyncAllowed(profile)) {
    return nullptr;  // Tor profiles and the like
  }
  syncer::SyncService* sync_service = SyncServiceFactory::GetForProfile(profile);
  if (!sync_service) {
    return nullptr;
  }
  return std::make_unique<SumoSyncNotifier>(
      sync_service, DeviceInfoSyncServiceFactory::GetForProfile(profile),
      g_browser_process->local_state(),
      g_browser_process->system_network_context_manager()
          ->GetSharedURLLoaderFactory());
}

bool SumoSyncNotifierFactory::ServiceIsCreatedWithBrowserContext() const {
  return true;
}

bool SumoSyncNotifierFactory::ServiceIsNULLWhileTesting() const {
  return true;
}

}  // namespace sumo_sync
