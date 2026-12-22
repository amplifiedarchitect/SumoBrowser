// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_UPDATE_SUMO_UPDATE_CONFIG_H_
#define CHROME_BROWSER_SUMO_UPDATE_SUMO_UPDATE_CONFIG_H_

#include <string>
#include <string_view>

#include "chrome/browser/sumo_update/buildflags.h"

// Where Sumo's updates come from, and what verifies them. Every updater asks here first:
// outside the official build (sumo_official_build, see buildflags.gni) there is no update
// URL and no key, and each updater stays off.
namespace sumo_update {

#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
// The Windows feed (browser_updater.h): one item, the newest release's signed update.
inline constexpr char kAppcastUrl[] = "https://amplifiedarchitect.com/sumo/appcast.xml";
// The Sparkle appcasts for macOS (chrome/browser/mac/sparkle_glue.mm), one per architecture:
// each item is a signed, notarized .dmg (publish_update.py appcast --platform mac).
inline constexpr char kMacAppcastArm64Url[] =
    "https://amplifiedarchitect.com/sumo/appcast-mac.xml";
inline constexpr char kMacAppcastX64Url[] =
    "https://amplifiedarchitect.com/sumo/appcast-mac-x86_64.xml";
// Bundled-extension catalog and update manifest (Chromium's update protocol).
inline constexpr char kExtensionsConfigUrl[] =
    "https://amplifiedarchitect.com/sumo/extensions/extensions.json";
inline constexpr char kExtensionsUpdateUrl[] =
    "https://amplifiedarchitect.com/sumo/extensions/update-manifest.xml";
// The assistant's engine (sumo_server): one item, a signed archive per platform
// (chrome/browser/sumo/server/sumo_server_updater.cc). It updates apart from the browser.
inline constexpr char kServerFeedUrl[] =
    "https://amplifiedarchitect.com/sumo/server/appcast.xml";
// Shields filter lists: manifest.json (signed) and the lists it names.
inline constexpr char kFiltersBaseUrl[] = "https://amplifiedarchitect.com/sumo/filters/";
// Sumo notifications: catalog.json and its signature catalog.json.sig.
inline constexpr char kNoticesCatalogUrl[] =
    "https://amplifiedarchitect.com/sumo/notices/catalog.json";
#endif

// True only in the official build.
bool UpdatesEnabled();

// The base64 Ed25519 key that verifies update feeds; empty outside the official build.
std::string_view PublicKey();

// The version update feeds compare: the Chromium version and Sumo's release number on it,
// e.g. "159.0.8154.59.2".
std::string FeedVersion();

}  // namespace sumo_update

#endif  // CHROME_BROWSER_SUMO_UPDATE_SUMO_UPDATE_CONFIG_H_
