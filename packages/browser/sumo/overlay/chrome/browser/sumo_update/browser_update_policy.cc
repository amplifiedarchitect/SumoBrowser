// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_update/browser_update_policy.h"

#include <algorithm>
#include <vector>

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "chrome/browser/sumo/server/sumo_appcast_parser.h"
#include "net/base/url_util.h"

namespace sumo_update {

FeedResult ReadFeed(const std::string& xml,
                    const base::Version& current,
                    std::optional<BrowserUpdate>& update) {
  update.reset();
  const std::optional<sumo_server::AppcastItem> item =
      sumo_server::SumoAppcastParser::ParseLatestItem(xml);
  if (!item || !item->version.IsValid() || !current.IsValid()) {
    return FeedResult::kUnreadable;
  }
  if (item->version <= current) {
    return FeedResult::kUpToDate;
  }
  // The browser's feed has one Windows installer and names no processor.
  const auto enclosure = std::ranges::find(
      item->enclosures, "windows", &sumo_server::AppcastEnclosure::os);
  if (enclosure == item->enclosures.end()) {
    return FeedResult::kUnreadable;
  }
  const GURL url(enclosure->url);
  const bool safe = url.SchemeIs("https") ||
                    (url.SchemeIs("http") && net::IsLocalhost(url));
  if (!safe || enclosure->length <= 0 || enclosure->signature.empty()) {
    return FeedResult::kUnreadable;
  }
  // The feed's version has Sumo's release number behind the four parts.
  const std::vector<uint32_t>& parts = item->version.components();
  std::string shown;
  for (size_t i = 0; i < std::min<size_t>(parts.size(), 4); ++i) {
    base::StrAppend(&shown, {i ? "." : "", base::NumberToString(parts[i])});
  }
  update = BrowserUpdate{shown, url, enclosure->length, enclosure->signature};
  return FeedResult::kUpdate;
}

int Percent(uint64_t done, int64_t total) {
  if (total <= 0) {
    return 0;
  }
  return static_cast<int>(
      std::min<uint64_t>(done * 100 / static_cast<uint64_t>(total), 100));
}

}  // namespace sumo_update
