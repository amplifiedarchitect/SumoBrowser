// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/sumo_shields_cookies.h"

#include <string>

#include "base/strings/strcat.h"
#include "chrome/browser/content_settings/host_content_settings_map_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"
#include "components/content_settings/core/browser/host_content_settings_map.h"
#include "components/content_settings/core/common/content_settings_pattern.h"
#include "components/content_settings/core/common/content_settings_types.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"

namespace sumo_shields {

void ApplyCookiesForHost(Profile* profile, std::string_view host) {
  if (!profile || host.empty()) {
    return;
  }
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile);
  if (!map) {
    return;
  }
  // The site the switch is for: this host as the top-level page, any scheme
  // and port. Its own party: the host's registrable domain and subdomains.
  const ContentSettingsPattern site = ContentSettingsPattern::FromString(host);
  const std::string domain =
      net::registry_controlled_domains::GetDomainAndRegistry(
          host,
          net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
  const ContentSettingsPattern own_party =
      domain.empty() ? site
                     : ContentSettingsPattern::FromString(
                           base::StrCat({"[*.]", domain}));
  if (!site.IsValid() || !own_party.IsValid()) {
    return;
  }

  const PrefService* prefs = profile->GetPrefs();
  const bool block = IsCategoryOnForHost(prefs, host, Category::kCookies);
  const bool block_by_default =
      IsCategoryOnByDefault(prefs, Category::kCookies);
  // Same as the default: no exception. Allowing third-party cookies on the
  // site: every cookie there allowed (Chromium's own per-site exception).
  // Blocking them while the default allows: every cookie there blocked but
  // its own party's (the more specific rule wins).
  ContentSetting any = CONTENT_SETTING_DEFAULT;
  ContentSetting own = CONTENT_SETTING_DEFAULT;
  if (block != block_by_default) {
    any = block ? CONTENT_SETTING_BLOCK : CONTENT_SETTING_ALLOW;
    own = block ? CONTENT_SETTING_ALLOW : CONTENT_SETTING_DEFAULT;
  }
  map->SetContentSettingCustomScope(ContentSettingsPattern::Wildcard(), site,
                                    ContentSettingsType::COOKIES, any);
  if (own_party != ContentSettingsPattern::Wildcard()) {
    map->SetContentSettingCustomScope(own_party, site,
                                      ContentSettingsType::COOKIES, own);
  }
}

}  // namespace sumo_shields
