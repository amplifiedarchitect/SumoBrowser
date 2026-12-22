// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_update/browser_update_policy.h"

#include "base/strings/strcat.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace sumo_update {
namespace {

std::string Feed(const std::string& version,
                 const std::string& enclosure_attributes) {
  return base::StrCat(
      {"<?xml version=\"1.0\"?><rss version=\"2.0\" xmlns:sparkle=\""
       "http://www.andymatuschak.org/xml-namespaces/sparkle\"><channel><item>"
       "<sparkle:version>",
       version, "</sparkle:version><enclosure ", enclosure_attributes,
       " type=\"application/octet-stream\"/></item></channel></rss>"});
}

constexpr char kGood[] =
    "url=\"https://example.com/Sumo-update.exe\" sparkle:os=\"windows\" "
    "sparkle:edSignature=\"c2ln\" length=\"2015785\"";

const base::Version kCurrent("160.5.8195.35.5");

TEST(BrowserUpdatePolicyTest, OffersOnlyANewerSumo) {
  std::optional<BrowserUpdate> update;
  ASSERT_EQ(FeedResult::kUpdate,
            ReadFeed(Feed("160.6.8195.35.6", kGood), kCurrent, update));
  EXPECT_EQ("160.6.8195.35", update->version);
  EXPECT_EQ("https://example.com/Sumo-update.exe", update->url.spec());
  EXPECT_EQ(2015785, update->size);
  EXPECT_EQ("c2ln", update->signature);

  for (const char* version :
       {"160.5.8195.35.5", "160.4.8195.35.4", "159.9.9999.99.9"}) {
    EXPECT_EQ(FeedResult::kUpToDate,
              ReadFeed(Feed(version, kGood), kCurrent, update));
    EXPECT_FALSE(update);
  }
  // Numbers, not text: 10 is newer than 5.
  EXPECT_EQ(FeedResult::kUpdate,
            ReadFeed(Feed("160.10.8195.35.10", kGood), kCurrent, update));
}

TEST(BrowserUpdatePolicyTest, RefusesAnOfferItCantCheck) {
  std::optional<BrowserUpdate> update;
  for (const char* enclosure : {
           "url=\"http://example.com/a.exe\" sparkle:os=\"windows\" "
           "sparkle:edSignature=\"c2ln\" length=\"5\"",
           "url=\"https://example.com/a.exe\" sparkle:os=\"windows\" "
           "sparkle:edSignature=\"\" length=\"5\"",
           "url=\"https://example.com/a.exe\" sparkle:os=\"windows\" "
           "sparkle:edSignature=\"c2ln\" length=\"0\"",
           "url=\"https://example.com/a.dmg\" sparkle:os=\"macos\" "
           "sparkle:edSignature=\"c2ln\" length=\"5\"",
       }) {
    EXPECT_EQ(FeedResult::kUnreadable,
              ReadFeed(Feed("160.6.8195.35.6", enclosure), kCurrent, update))
        << enclosure;
    EXPECT_FALSE(update);
  }
  EXPECT_EQ(FeedResult::kUnreadable,
            ReadFeed("<html>offline</html>", kCurrent, update));
  EXPECT_EQ(FeedResult::kUnreadable, ReadFeed("", kCurrent, update));
}

TEST(BrowserUpdatePolicyTest, Percent) {
  EXPECT_EQ(0, Percent(0, 200));
  EXPECT_EQ(50, Percent(100, 200));
  EXPECT_EQ(100, Percent(300, 200));
  EXPECT_EQ(0, Percent(5, 0));
}

}  // namespace
}  // namespace sumo_update
