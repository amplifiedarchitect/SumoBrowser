// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_notices/sumo_notices_catalog.h"

#include <string>
#include <string_view>
#include <vector>

#include "base/base64.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "third_party/boringssl/src/include/openssl/curve25519.h"

namespace sumo_notices {
namespace {

base::Time T(std::string_view s) {
  return ParseUtcTime(s).value();
}

// A 1x1 PNG.
constexpr char kPng[] =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlE"
    "QVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

std::vector<Notice> Parse(const std::string& json) {
  return ParseCatalog(json).value();
}

PickContext Ready() {
  PickContext c;
  c.first_run = T("2026-12-01");
  c.now = T("2026-12-11T12:00Z");
  c.current_version = base::Version("155.0.7826.0.3");
  return c;
}

TEST(SumoNoticesCatalogTest, ParsesAFullNotice) {
  std::vector<Notice> n = Parse(std::string(R"json({"notices": [{
      "id": "sumo-155-4", "kind": "update", "title": "New Sumo update",
      "text": "Download today", "link": "https://amplifiedarchitect.com/sumo",
      "image": ")json") + kPng + R"json(", "start": "2026-12-11",
      "end": "2026-12-25T18:30:00Z", "priority": 2,
      "version": "155.0.7826.0.4"}]})json");
  ASSERT_EQ(1u, n.size());
  EXPECT_EQ("sumo-155-4", n[0].id);
  EXPECT_EQ(Kind::kUpdate, n[0].kind);
  EXPECT_EQ(u"New Sumo update", n[0].title);
  EXPECT_EQ(u"Download today", n[0].text);
  EXPECT_EQ(GURL("https://amplifiedarchitect.com/sumo"), n[0].link);
  EXPECT_FALSE(n[0].image.empty());
  EXPECT_EQ(T("2026-12-11T00:00Z"), *n[0].start);
  EXPECT_EQ(2, n[0].priority);
  EXPECT_EQ(base::Version("155.0.7826.0.4"), n[0].version);
}

TEST(SumoNoticesCatalogTest, SkipsBadNoticesKeepsTheRest) {
  std::vector<Notice> n = Parse(R"json({"notices": [
      {"id": "ok", "text": "fine", "link": "https://a.example/"},
      {"id": "no link", "text": "bad id"},
      {"id": "js", "text": "x", "link": "javascript:alert(1)"},
      {"id": "noid-text", "link": "https://a.example/"},
      {"id": "kind", "kind": "popup", "text": "x", "link": "https://a.example/"},
      {"id": "img", "text": "x", "link": "https://a.example/",
       "image": "data:text/html;base64,PGI+"},
      {"id": "upd", "kind": "update", "text": "x", "link": "https://a.example/"},
      {"id": "date", "text": "x", "link": "https://a.example/", "end": "soon"},
      {"id": "ok", "text": "repeat id", "link": "https://a.example/"},
      "not a dict"]})json");
  ASSERT_EQ(1u, n.size());
  EXPECT_EQ("ok", n[0].id);
  EXPECT_EQ(Kind::kNews, n[0].kind);
}

TEST(SumoNoticesCatalogTest, RefusesWhatIsNotACatalog) {
  EXPECT_FALSE(ParseCatalog("").has_value());
  EXPECT_FALSE(ParseCatalog("[]").has_value());
  EXPECT_FALSE(ParseCatalog(R"json({"items": []})json").has_value());
  EXPECT_TRUE(ParseCatalog(R"json({"notices": []})json").has_value());
}

TEST(SumoNoticesCatalogTest, TextIsOnePlainLineWithinLimits) {
  std::vector<Notice> n = Parse(
      R"json({"notices": [{"id": "a", "text": "  two\nlines  ",
          "link": "https://a.example/"},
         {"id": "b", "link": "https://a.example/", "text": ")json" +
      std::string(kMaxTextChars + 1, 'x') + R"json("}]})json");
  ASSERT_EQ(1u, n.size());
  EXPECT_EQ(u"two lines", n[0].text);
}

TEST(SumoNoticesCatalogTest, ParsesUtcTimes) {
  EXPECT_TRUE(ParseUtcTime("2026-12-11").has_value());
  EXPECT_TRUE(ParseUtcTime("2026-12-11T09:30Z").has_value());
  EXPECT_EQ(T("2026-12-11T09:30Z") + base::Seconds(15),
            T("2026-12-11T09:30:15Z"));
  EXPECT_FALSE(ParseUtcTime("2026-13-01").has_value());
  EXPECT_FALSE(ParseUtcTime("2026-12-11 09:30").has_value());
  EXPECT_FALSE(ParseUtcTime("12/11/2026").has_value());
  EXPECT_FALSE(ParseUtcTime("2026-12-11T09:30+01").has_value());
}

TEST(SumoNoticesCatalogTest, VerifiesTheSignature) {
  uint8_t public_key[32], private_key[64], sig[64];
  ED25519_keypair(public_key, private_key);
  const std::string body = R"json({"notices": []})json";
  ED25519_sign(sig, reinterpret_cast<const uint8_t*>(body.data()), body.size(),
               private_key);
  const std::string key_b64 = base::Base64Encode(public_key);
  const std::string sig_b64 = base::Base64Encode(sig);
  EXPECT_TRUE(VerifySignature(body, sig_b64, key_b64));
  EXPECT_FALSE(VerifySignature(body + " ", sig_b64, key_b64));
  EXPECT_FALSE(VerifySignature(body, sig_b64, ""));
  EXPECT_FALSE(VerifySignature(body, "", key_b64));
}

TEST(SumoNoticesCatalogTest, VerifiesByEitherKeyOnly) {
  uint8_t in_use[32], in_use_private[64], spare[32], spare_private[64];
  uint8_t other[32], other_private[64], sig[64];
  ED25519_keypair(in_use, in_use_private);
  ED25519_keypair(spare, spare_private);
  ED25519_keypair(other, other_private);
  const std::string body = R"json({"serial": 1, "notices": []})json";
  const std::string in_use_b64 = base::Base64Encode(in_use);
  const std::string spare_b64 = base::Base64Encode(spare);
  const std::vector<std::string_view> keys = {in_use_b64, spare_b64};
  auto sign = [&](const uint8_t* private_key) {
    ED25519_sign(sig, reinterpret_cast<const uint8_t*>(body.data()),
                 body.size(), private_key);
    return base::Base64Encode(sig);
  };
  EXPECT_TRUE(VerifySignatureByAny(body, sign(in_use_private), keys));
  EXPECT_TRUE(VerifySignatureByAny(body, sign(spare_private), keys));
  EXPECT_FALSE(VerifySignatureByAny(body, sign(other_private), keys));
  EXPECT_FALSE(VerifySignatureByAny(body, sign(in_use_private), {}));
}

TEST(SumoNoticesCatalogTest, ParsesTheSerial) {
  EXPECT_EQ(ParseCatalogSerial(R"json({"serial": 1, "notices": []})json"), 1);
  EXPECT_EQ(
      ParseCatalogSerial(R"json({"serial": 1781654400, "notices": []})json"),
      1781654400);
  EXPECT_EQ(ParseCatalogSerial(
                R"json({"serial": 9007199254740992, "notices": []})json"),
            9007199254740992);
  EXPECT_FALSE(ParseCatalogSerial(R"json({"notices": []})json"));
  EXPECT_FALSE(ParseCatalogSerial(R"json({"serial": 0, "notices": []})json"));
  EXPECT_FALSE(ParseCatalogSerial(R"json({"serial": -5, "notices": []})json"));
  EXPECT_FALSE(ParseCatalogSerial(R"json({"serial": 2.5, "notices": []})json"));
  EXPECT_FALSE(
      ParseCatalogSerial(R"json({"serial": "7", "notices": []})json"));
  EXPECT_FALSE(ParseCatalogSerial("not json"));
  // The serial sits beside the notices; the notices parse as before.
  EXPECT_EQ(Parse(R"json({"serial": 3, "notices": []})json").size(), 0u);
}

TEST(SumoNoticesCatalogTest, NoneOnTheFirstDay) {
  PickContext c = Ready();
  c.first_run = c.now - base::Hours(23);
  EXPECT_FALSE(PacingAllows(c));
  c.first_run = c.now - base::Hours(25);
  EXPECT_TRUE(PacingAllows(c));
  c.first_run = base::Time();
  EXPECT_FALSE(PacingAllows(c));
}

TEST(SumoNoticesCatalogTest, AtMostOneEveryInterval) {
  PickContext c = Ready();
  c.last_shown = c.now - base::Days(2);
  EXPECT_FALSE(PacingAllows(c));
  c.last_shown = c.now - base::Days(3);
  EXPECT_TRUE(PacingAllows(c));
  c.interval = base::Days(7);
  EXPECT_FALSE(PacingAllows(c));
  // A clock set far back does not silence them for good.
  c.last_shown = c.now + base::Days(30);
  EXPECT_TRUE(PacingAllows(c));
  // The test feed skips the rate and the first day.
  c.last_shown = c.now - base::Minutes(1);
  c.first_run = c.now;
  c.ignore_pacing = true;
  EXPECT_TRUE(PacingAllows(c));
}

TEST(SumoNoticesCatalogTest, EachNoticeOnce) {
  std::vector<Notice> n = Parse(R"json({"notices": [
      {"id": "a", "text": "a", "link": "https://a.example/"},
      {"id": "b", "text": "b", "link": "https://a.example/"}]})json");
  PickContext c = Ready();
  EXPECT_EQ(0u, PickNotice(n, c));
  c.shown_ids = {"a"};
  EXPECT_EQ(1u, PickNotice(n, c));
  c.shown_ids = {"a", "b"};
  EXPECT_FALSE(PickNotice(n, c).has_value());
}

TEST(SumoNoticesCatalogTest, OnlyWithinItsDates) {
  std::vector<Notice> n = Parse(R"json({"notices": [
      {"id": "later", "text": "x", "link": "https://a.example/",
       "start": "2026-12-12"},
      {"id": "over", "text": "x", "link": "https://a.example/",
       "end": "2026-12-11T12:00Z"}]})json");
  PickContext c = Ready();
  EXPECT_FALSE(PickNotice(n, c).has_value());
  c.now = T("2026-12-12");
  EXPECT_EQ(0u, PickNotice(n, c));
}

TEST(SumoNoticesCatalogTest, UpdateOnlyToAnOlderSumo) {
  std::vector<Notice> n = Parse(R"json({"notices": [
      {"id": "u", "kind": "update", "text": "x", "link": "https://a.example/",
       "version": "155.0.7826.0.4"}]})json");
  PickContext c = Ready();
  EXPECT_EQ(0u, PickNotice(n, c));
  c.current_version = base::Version("155.0.7826.0.4");
  EXPECT_FALSE(PickNotice(n, c).has_value());
  c.current_version = base::Version("159.0.1.0.1");
  EXPECT_FALSE(PickNotice(n, c).has_value());
}

TEST(SumoNoticesCatalogTest, HighestPriorityThenNewest) {
  std::vector<Notice> n = Parse(R"json({"notices": [
      {"id": "old", "text": "x", "link": "https://a.example/",
       "start": "2026-12-01"},
      {"id": "new", "text": "x", "link": "https://a.example/",
       "start": "2026-12-10"},
      {"id": "top", "text": "x", "link": "https://a.example/",
       "start": "2026-11-01", "priority": 5}]})json");
  PickContext c = Ready();
  EXPECT_EQ(2u, PickNotice(n, c));
  c.shown_ids = {"top"};
  EXPECT_EQ(1u, PickNotice(n, c));
}

TEST(SumoNoticesCatalogTest, NothingWhenThePaceSaysNo) {
  std::vector<Notice> n = Parse(R"json({"notices": [
      {"id": "a", "text": "a", "link": "https://a.example/"}]})json");
  PickContext c = Ready();
  c.last_shown = c.now - base::Hours(1);
  EXPECT_FALSE(PickNotice(n, c).has_value());
}

}  // namespace
}  // namespace sumo_notices
