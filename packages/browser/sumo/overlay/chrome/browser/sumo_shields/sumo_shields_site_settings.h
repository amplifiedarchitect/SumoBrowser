// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Shields per site. The global switch (Settings > Advanced > Shields,
// sumo.shields_enabled) is the default for every site; the toolbar switch
// "Shields for this site" stores an override for one host in
// sumo.shields_sites ({"www.example.com": false}). Keyed by the exact host
// of the tab's top-level page, like Brave. Incognito and Tor windows read the
// regular profile's list; a change made there lasts until the window closes.
//
// Under the site switch, four kinds of protection each have their own switch
// (the Shields panel; defaults in Settings > Advanced > Shields): trackers &
// ads, fingerprinting, cookies (third-party cookies blocked) and the HTTPS
// upgrade. Their defaults are kAdsPref, kFingerprintingPref, kHttpsUpgradePref
// and, for cookies, Chromium's own profile.cookie_controls_mode. A site's own
// choice for one kind lives in sumo.shields_site_categories
// ({"www.example.com": {"fingerprinting": false}}), only where it differs from
// the default. Shields off for the site turns every kind off there.

#ifndef CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_SITE_SETTINGS_H_
#define CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_SITE_SETTINGS_H_

#include <optional>
#include <string>
#include <string_view>
#include <vector>

class GURL;
class PrefService;

namespace user_prefs {
class PrefRegistrySyncable;
}

namespace sumo_shields {

// Registered in sumo_prefs.cc (default true). Held here too so this
// component does not depend on the sumo component.
inline constexpr char kShieldsEnabledPref[] = "sumo.shields_enabled";
// Dictionary host -> bool, registered by RegisterSiteSettingsPrefs().
inline constexpr char kShieldsSitesPref[] = "sumo.shields_sites";
// The kinds' defaults (true), registered by RegisterSiteSettingsPrefs().
inline constexpr char kAdsPref[] = "sumo.shields.ads";
inline constexpr char kFingerprintingPref[] = "sumo.shields.fingerprinting";
inline constexpr char kHttpsUpgradePref[] = "sumo.shields.https_upgrade";
// Dictionary host -> {kind: bool}, registered by RegisterSiteSettingsPrefs().
inline constexpr char kSiteCategoriesPref[] = "sumo.shields_site_categories";

// The kinds of protection under the site switch.
enum class Category {
  kAds,             // trackers & ads: network blocking + cosmetic filters
  kFingerprinting,  // canvas, WebGL, audio, navigator, screen, fonts
  kCookies,         // third-party cookies blocked
  kHttpsUpgrade,    // plain-HTTP pages tried over HTTPS first
};

// "ads", "fingerprinting", "cookies", "https": the keys in
// kSiteCategoriesPref, the Shields CDP domain and the Settings page.
std::string_view CategoryKey(Category category);
std::optional<Category> CategoryFromKey(std::string_view key);

void RegisterSiteSettingsPrefs(user_prefs::PrefRegistrySyncable* registry);

// The host a site setting is stored under: the host of an http(s) URL; empty
// for pages Shields do not handle (chrome://, file://, extension pages).
std::string SiteKeyForUrl(const GURL& url);

// Whether Shields block on pages whose top-level host is `host`: the site's
// override, else the global switch. Null `prefs` (tests) means on.
bool IsShieldsOnForHost(const PrefService* prefs, std::string_view host);

// The site's own setting, if it has one.
std::optional<bool> GetSiteOverride(const PrefService* prefs,
                                    std::string_view host);

// Stores Shields on/off for `host`. A value equal to the global switch removes
// the override, so the list holds only real exceptions.
void SetShieldsForHost(PrefService* prefs, std::string_view host, bool on);

// The default of `category` for every site (Settings). Null `prefs`: on.
bool IsCategoryOnByDefault(const PrefService* prefs, Category category);

// A site's own choice for `category`, if it has one.
std::optional<bool> GetCategoryOverride(const PrefService* prefs,
                                        std::string_view host,
                                        Category category);

// Whether `category` protects pages whose top-level host is `host`: Shields on
// for the site, and the site's choice for the kind, else its default. For
// cookies only the site's own Shields switch counts: the global switch leaves
// Chromium's cookie setting as the user set it.
bool IsCategoryOnForHost(const PrefService* prefs,
                         std::string_view host,
                         Category category);

// Stores the site's choice for `category`; a value equal to the default
// removes it. Cookies: the caller also applies it to Chromium's cookie
// settings (sumo_shields_cookies.h).
void SetCategoryForHost(PrefService* prefs,
                        std::string_view host,
                        Category category,
                        bool on);

// The hosts with their own choice for any kind (Settings lists them).
std::vector<std::string> HostsWithCategoryOverrides(const PrefService* prefs);

// Removes every choice of `host`: the site switch and the kinds.
void ResetSite(PrefService* prefs, std::string_view host);

// True when Shields are on somewhere: the global switch, or any site turned on
// while the global switch is off. False lets the network hook skip the proxy.
bool IsShieldsOnAnywhere(const PrefService* prefs);

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_SITE_SETTINGS_H_
