// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_SERVICE_FACTORY_H_
#define CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_SERVICE_FACTORY_H_

#include "base/no_destructor.h"
#include "chrome/browser/profiles/profile_keyed_service_factory.h"

namespace content {
class BrowserContext;
}

namespace sumo_shields {

class AdblockService;

class AdblockServiceFactory : public ProfileKeyedServiceFactory {
 public:
  static AdblockService* GetForBrowserContext(content::BrowserContext* context);
  static AdblockServiceFactory* GetInstance();

  AdblockServiceFactory(const AdblockServiceFactory&) = delete;
  AdblockServiceFactory& operator=(const AdblockServiceFactory&) = delete;

 private:
  friend base::NoDestructor<AdblockServiceFactory>;

  AdblockServiceFactory();
  ~AdblockServiceFactory() override;

  // BrowserContextKeyedServiceFactory:
  std::unique_ptr<KeyedService> BuildServiceInstanceForBrowserContext(
      content::BrowserContext* context) const override;
  // Built with the profile so the engine is ready before the first page loads.
  bool ServiceIsCreatedWithBrowserContext() const override;
  // The per-site Shields settings (sumo_shields_site_settings.h).
  void RegisterProfilePrefs(
      user_prefs::PrefRegistrySyncable* registry) override;
};

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_SERVICE_FACTORY_H_
