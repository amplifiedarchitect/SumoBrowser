// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"

#include "base/values.h"
#include "components/content_settings/core/browser/cookie_settings.h"
#include "components/content_settings/core/common/pref_names.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "url/gurl.h"

namespace sumo_shields {

namespace {

bool GlobalSwitch(const PrefService* prefs) {
  return prefs->GetBoolean(kShieldsEnabledPref);
}

constexpr struct {
  Category category;
  std::string_view key;
} kCategoryKeys[] = {
    {Category::kAds, "ads"},
    {Category::kFingerprinting, "fingerprinting"},
    {Category::kCookies, "cookies"},
    {Category::kHttpsUpgrade, "https"},
};

}  // namespace

void RegisterSiteSettingsPrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterDictionaryPref(kShieldsSitesPref);
  registry->RegisterBooleanPref(kAdsPref, true);
  registry->RegisterBooleanPref(kFingerprintingPref, true);
  registry->RegisterBooleanPref(kHttpsUpgradePref, true);
  registry->RegisterDictionaryPref(kSiteCategoriesPref);
}

std::string_view CategoryKey(Category category) {
  for (const auto& entry : kCategoryKeys) {
    if (entry.category == category) {
      return entry.key;
    }
  }
  return std::string_view();
}

std::optional<Category> CategoryFromKey(std::string_view key) {
  for (const auto& entry : kCategoryKeys) {
    if (entry.key == key) {
      return entry.category;
    }
  }
  return std::nullopt;
}

bool IsCategoryOnByDefault(const PrefService* prefs, Category category) {
  if (!prefs) {
    return true;
  }
  switch (category) {
    case Category::kAds:
      return prefs->GetBoolean(kAdsPref);
    case Category::kFingerprinting:
      return prefs->GetBoolean(kFingerprintingPref);
    case Category::kHttpsUpgrade:
      return prefs->GetBoolean(kHttpsUpgradePref);
    case Category::kCookies:
      return static_cast<content_settings::CookieControlsMode>(
                 prefs->GetInteger(prefs::kCookieControlsMode)) !=
             content_settings::CookieControlsMode::kOff;
  }
  return true;
}

std::optional<bool> GetCategoryOverride(const PrefService* prefs,
                                        std::string_view host,
                                        Category category) {
  if (!prefs || host.empty()) {
    return std::nullopt;
  }
  const base::DictValue* site =
      prefs->GetDict(kSiteCategoriesPref).FindDict(host);
  if (!site) {
    return std::nullopt;
  }
  return site->FindBool(CategoryKey(category));
}

bool IsCategoryOnForHost(const PrefService* prefs,
                         std::string_view host,
                         Category category) {
  // Cookies are Chromium's own setting (Settings > Privacy): the global
  // Shields switch leaves them as set; Shields off for one site allows them
  // there, like Brave.
  if (category == Category::kCookies) {
    if (GetSiteOverride(prefs, host) == false) {
      return false;
    }
  } else if (!IsShieldsOnForHost(prefs, host)) {
    return false;
  }
  return GetCategoryOverride(prefs, host, category)
      .value_or(IsCategoryOnByDefault(prefs, category));
}

void SetCategoryForHost(PrefService* prefs,
                        std::string_view host,
                        Category category,
                        bool on) {
  if (!prefs || host.empty()) {
    return;
  }
  ScopedDictPrefUpdate update(prefs, kSiteCategoriesPref);
  base::DictValue* site = update->EnsureDict(host);
  if (on == IsCategoryOnByDefault(prefs, category)) {
    site->Remove(CategoryKey(category));
  } else {
    site->Set(CategoryKey(category), on);
  }
  if (site->empty()) {
    update->Remove(host);
  }
}

std::vector<std::string> HostsWithCategoryOverrides(const PrefService* prefs) {
  std::vector<std::string> hosts;
  if (!prefs) {
    return hosts;
  }
  for (const auto [host, value] : prefs->GetDict(kSiteCategoriesPref)) {
    if (value.is_dict() && !value.GetDict().empty()) {
      hosts.push_back(host);
    }
  }
  return hosts;
}

void ResetSite(PrefService* prefs, std::string_view host) {
  if (!prefs || host.empty()) {
    return;
  }
  ScopedDictPrefUpdate(prefs, kShieldsSitesPref)->Remove(host);
  ScopedDictPrefUpdate(prefs, kSiteCategoriesPref)->Remove(host);
}

std::string SiteKeyForUrl(const GURL& url) {
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
    return std::string();
  }
  return std::string(url.host());
}

std::optional<bool> GetSiteOverride(const PrefService* prefs,
                                    std::string_view host) {
  if (!prefs || host.empty()) {
    return std::nullopt;
  }
  return prefs->GetDict(kShieldsSitesPref).FindBool(host);
}

bool IsShieldsOnForHost(const PrefService* prefs, std::string_view host) {
  if (!prefs) {
    return true;
  }
  return GetSiteOverride(prefs, host).value_or(GlobalSwitch(prefs));
}

void SetShieldsForHost(PrefService* prefs, std::string_view host, bool on) {
  if (!prefs || host.empty()) {
    return;
  }
  ScopedDictPrefUpdate update(prefs, kShieldsSitesPref);
  if (on == GlobalSwitch(prefs)) {
    update->Remove(host);
  } else {
    update->Set(host, on);
  }
}

bool IsShieldsOnAnywhere(const PrefService* prefs) {
  if (!prefs || GlobalSwitch(prefs)) {
    return true;
  }
  for (const auto [host, value] : prefs->GetDict(kShieldsSitesPref)) {
    if (value.is_bool() && value.GetBool()) {
      return true;
    }
  }
  return false;
}

}  // namespace sumo_shields
