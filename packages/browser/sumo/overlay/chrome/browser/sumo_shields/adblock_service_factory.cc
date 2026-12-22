// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/adblock_service_factory.h"

#include "chrome/browser/content_settings/cookie_settings_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_shields/adblock_service.h"
#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"

namespace sumo_shields {

// static
AdblockService* AdblockServiceFactory::GetForBrowserContext(
    content::BrowserContext* context) {
  return static_cast<AdblockService*>(
      GetInstance()->GetServiceForBrowserContext(context, /*create=*/true));
}

// static
AdblockServiceFactory* AdblockServiceFactory::GetInstance() {
  static base::NoDestructor<AdblockServiceFactory> instance;
  return instance.get();
}

AdblockServiceFactory::AdblockServiceFactory()
    : ProfileKeyedServiceFactory(
          "SumoShieldsAdblockService",
          // Block ads in regular and incognito/guest browsing alike; each gets
          // its own engine instance.
          ProfileSelections::Builder()
              .WithRegular(ProfileSelection::kOwnInstance)
              .WithGuest(ProfileSelection::kOwnInstance)
              .WithSystem(ProfileSelection::kNone)
              .WithAshInternals(ProfileSelection::kNone)
              .Build()) {
  // Shields' cookies switch writes Chromium's cookie exceptions.
  DependsOn(CookieSettingsFactory::GetInstance());
}

AdblockServiceFactory::~AdblockServiceFactory() = default;

std::unique_ptr<KeyedService>
AdblockServiceFactory::BuildServiceInstanceForBrowserContext(
    content::BrowserContext* context) const {
  Profile* profile = Profile::FromBrowserContext(context);
  return std::make_unique<AdblockService>(profile->GetPrefs(), profile);
}

bool AdblockServiceFactory::ServiceIsCreatedWithBrowserContext() const {
  return true;
}

void AdblockServiceFactory::RegisterProfilePrefs(
    user_prefs::PrefRegistrySyncable* registry) {
  RegisterSiteSettingsPrefs(registry);
}

}  // namespace sumo_shields
