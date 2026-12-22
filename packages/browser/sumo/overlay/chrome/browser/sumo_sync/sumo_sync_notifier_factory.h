// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_SYNC_SUMO_SYNC_NOTIFIER_FACTORY_H_
#define CHROME_BROWSER_SUMO_SYNC_SUMO_SYNC_NOTIFIER_FACTORY_H_

#include <memory>

#include "base/no_destructor.h"
#include "chrome/browser/profiles/profile_keyed_service_factory.h"

namespace sumo_sync {

class SumoSyncNotifier;

// One notifier for each regular profile, built with it.
class SumoSyncNotifierFactory : public ProfileKeyedServiceFactory {
 public:
  static SumoSyncNotifier* GetForProfile(Profile* profile);
  static SumoSyncNotifierFactory* GetInstance();

  SumoSyncNotifierFactory(const SumoSyncNotifierFactory&) = delete;
  SumoSyncNotifierFactory& operator=(const SumoSyncNotifierFactory&) = delete;

 private:
  friend base::NoDestructor<SumoSyncNotifierFactory>;

  SumoSyncNotifierFactory();
  ~SumoSyncNotifierFactory() override;

  // BrowserContextKeyedServiceFactory:
  std::unique_ptr<KeyedService> BuildServiceInstanceForBrowserContext(
      content::BrowserContext* context) const override;
  bool ServiceIsCreatedWithBrowserContext() const override;
  bool ServiceIsNULLWhileTesting() const override;
};

}  // namespace sumo_sync

#endif  // CHROME_BROWSER_SUMO_SYNC_SUMO_SYNC_NOTIFIER_FACTORY_H_
