// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_UPDATE_BROWSER_UPDATE_POLICY_H_
#define CHROME_BROWSER_SUMO_UPDATE_BROWSER_UPDATE_POLICY_H_

#include <stdint.h>

#include <optional>
#include <string>

#include "base/version.h"
#include "url/gurl.h"

namespace sumo_update {

// A newer Sumo the feed offers.
struct BrowserUpdate {
  // As About shows it, e.g. "160.6.8195.35".
  std::string version;
  GURL url;
  int64_t size = 0;
  std::string signature;  // Ed25519, base64.
};

enum class FeedResult { kUpdate, kUpToDate, kUnreadable };

// Reads the browser's feed (kAppcastUrl) for the Sumo `current` (FeedVersion()). `update` is set
// only for kUpdate. An offer without a size, a signature or an https address is unreadable; a
// loopback http address is the update tests' own feed.
FeedResult ReadFeed(const std::string& xml,
                    const base::Version& current,
                    std::optional<BrowserUpdate>& update);

// 0 to 100.
int Percent(uint64_t done, int64_t total);

}  // namespace sumo_update

#endif  // CHROME_BROWSER_SUMO_UPDATE_BROWSER_UPDATE_POLICY_H_
