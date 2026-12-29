diff --git a/chrome/browser/sumo/server/sumo_appcast_parser_unittest.cc b/chrome/browser/sumo/server/sumo_appcast_parser_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..28897bdd9adffa00cff853f28f8d5f54a94e7d98
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_appcast_parser_unittest.cc
@@ -0,0 +1,314 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_appcast_parser.h"
+
+#include "testing/gtest/include/gtest/gtest.h"
+
+namespace sumo_server {
+namespace {
+
+// =============================================================================
+// Valid XML Parsing
+// =============================================================================
+
+TEST(SumoAppcastParserTest, ParsesValidAppcastWithSingleItem) {
+  const char kValidXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel>
+        <item>
+          <sparkle:version>1.0.0</sparkle:version>
+          <pubDate>Wed, 13 Nov 2024 17:30:00 -0700</pubDate>
+          <enclosure
+            url="https://cdn.example.com/server-1.0.0-macos-arm64.zip"
+            sparkle:os="macos"
+            sparkle:arch="arm64"
+            sparkle:edSignature="base64signature=="
+            length="12345678"
+            type="application/zip"/>
+        </item>
+      </channel>
+    </rss>
+  )";
+
+  auto item = SumoAppcastParser::ParseLatestItem(kValidXml);
+
+  ASSERT_TRUE(item.has_value());
+  EXPECT_EQ(base::Version("1.0.0"), item->version);
+  ASSERT_EQ(1u, item->enclosures.size());
+  EXPECT_EQ("https://cdn.example.com/server-1.0.0-macos-arm64.zip",
+            item->enclosures[0].url);
+  EXPECT_EQ("macos", item->enclosures[0].os);
+  EXPECT_EQ("arm64", item->enclosures[0].arch);
+  EXPECT_EQ("base64signature==", item->enclosures[0].signature);
+  EXPECT_EQ(12345678, item->enclosures[0].length);
+}
+
+TEST(SumoAppcastParserTest, ParsesMultipleEnclosuresPerItem) {
+  const char kMultiPlatformXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel>
+        <item>
+          <sparkle:version>2.0.0</sparkle:version>
+          <enclosure url="https://example.com/macos-arm64.zip"
+                     sparkle:os="macos" sparkle:arch="arm64"
+                     sparkle:edSignature="sig1" length="1000"/>
+          <enclosure url="https://example.com/macos-x64.zip"
+                     sparkle:os="macos" sparkle:arch="x86_64"
+                     sparkle:edSignature="sig2" length="1100"/>
+          <enclosure url="https://example.com/linux-x64.zip"
+                     sparkle:os="linux" sparkle:arch="x86_64"
+                     sparkle:edSignature="sig3" length="1200"/>
+          <enclosure url="https://example.com/windows-x64.zip"
+                     sparkle:os="windows" sparkle:arch="x86_64"
+                     sparkle:edSignature="sig4" length="1300"/>
+        </item>
+      </channel>
+    </rss>
+  )";
+
+  auto item = SumoAppcastParser::ParseLatestItem(kMultiPlatformXml);
+
+  ASSERT_TRUE(item.has_value());
+  EXPECT_EQ(base::Version("2.0.0"), item->version);
+  EXPECT_EQ(4u, item->enclosures.size());
+}
+
+TEST(SumoAppcastParserTest, ParseAllItems_ReturnsMultipleVersions) {
+  const char kMultiVersionXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel>
+        <item>
+          <sparkle:version>2.0.0</sparkle:version>
+          <enclosure url="https://example.com/v2.zip" sparkle:os="macos"
+                     sparkle:arch="arm64" sparkle:edSignature="sig" length="100"/>
+        </item>
+        <item>
+          <sparkle:version>1.5.0</sparkle:version>
+          <enclosure url="https://example.com/v1.5.zip" sparkle:os="macos"
+                     sparkle:arch="arm64" sparkle:edSignature="sig" length="100"/>
+        </item>
+        <item>
+          <sparkle:version>1.0.0</sparkle:version>
+          <enclosure url="https://example.com/v1.zip" sparkle:os="macos"
+                     sparkle:arch="arm64" sparkle:edSignature="sig" length="100"/>
+        </item>
+      </channel>
+    </rss>
+  )";
+
+  auto items = SumoAppcastParser::ParseAllItems(kMultiVersionXml);
+
+  ASSERT_EQ(3u, items.size());
+  EXPECT_EQ(base::Version("2.0.0"), items[0].version);
+  EXPECT_EQ(base::Version("1.5.0"), items[1].version);
+  EXPECT_EQ(base::Version("1.0.0"), items[2].version);
+}
+
+// =============================================================================
+// Invalid/Edge Case XML
+// =============================================================================
+
+TEST(SumoAppcastParserTest, ReturnsNulloptForInvalidXml) {
+  auto item = SumoAppcastParser::ParseLatestItem("not valid xml at all");
+  EXPECT_FALSE(item.has_value());
+}
+
+TEST(SumoAppcastParserTest, ReturnsNulloptForEmptyString) {
+  auto item = SumoAppcastParser::ParseLatestItem("");
+  EXPECT_FALSE(item.has_value());
+}
+
+TEST(SumoAppcastParserTest, ReturnsNulloptForEmptyChannel) {
+  const char kEmptyXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel></channel>
+    </rss>
+  )";
+
+  auto item = SumoAppcastParser::ParseLatestItem(kEmptyXml);
+  EXPECT_FALSE(item.has_value());
+}
+
+TEST(SumoAppcastParserTest, ReturnsNulloptForMissingVersion) {
+  const char kNoVersionXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel>
+        <item>
+          <enclosure url="https://example.com/download.zip"
+                     sparkle:os="macos" sparkle:arch="arm64"/>
+        </item>
+      </channel>
+    </rss>
+  )";
+
+  auto item = SumoAppcastParser::ParseLatestItem(kNoVersionXml);
+  EXPECT_FALSE(item.has_value());
+}
+
+TEST(SumoAppcastParserTest, HandlesItemWithNoEnclosures) {
+  const char kNoEnclosureXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel>
+        <item>
+          <sparkle:version>1.0.0</sparkle:version>
+        </item>
+      </channel>
+    </rss>
+  )";
+
+  auto item = SumoAppcastParser::ParseLatestItem(kNoEnclosureXml);
+
+  // Parser should return item with empty enclosures
+  if (item.has_value()) {
+    EXPECT_TRUE(item->enclosures.empty());
+  }
+}
+
+TEST(SumoAppcastParserTest, ParseAllItems_ReturnsEmptyForInvalidXml) {
+  auto items = SumoAppcastParser::ParseAllItems("invalid xml");
+  EXPECT_TRUE(items.empty());
+}
+
+TEST(SumoAppcastParserTest, ParseAllItems_ReturnsEmptyForEmptyChannel) {
+  const char kEmptyXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel></channel>
+    </rss>
+  )";
+
+  auto items = SumoAppcastParser::ParseAllItems(kEmptyXml);
+  EXPECT_TRUE(items.empty());
+}
+
+// =============================================================================
+// Edge Cases
+// =============================================================================
+
+// The server's code beside whole programs: an older Sumo reads the enclosures.
+TEST(SumoAppcastParserTest, ReadsTheServersCode) {
+  const char kCodeXml[] = R"(
+<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" xmlns:sumo="urn:sumo:update">
+  <channel>
+    <item>
+      <sparkle:version>1.0.0</sparkle:version>
+      <enclosure url="https://example.com/windows.zip"
+                 sparkle:os="windows" sparkle:arch="x86_64"
+                 sparkle:edSignature="program==" length="400" type="application/zip" />
+      <sumo:code url="https://example.com/code.zip"
+                 sumo:runtime="1.3.10"
+                 sparkle:edSignature="code==" length="25" type="application/zip" />
+    </item>
+  </channel>
+</rss>)";
+  const auto item = SumoAppcastParser::ParseLatestItem(kCodeXml);
+  ASSERT_TRUE(item.has_value());
+  ASSERT_EQ(1u, item->enclosures.size());
+  EXPECT_EQ("https://example.com/windows.zip", item->enclosures[0].url);
+  ASSERT_TRUE(item->code.has_value());
+  EXPECT_EQ("https://example.com/code.zip", item->code->url);
+  EXPECT_EQ("code==", item->code->signature);
+  EXPECT_EQ(25, item->code->length);
+  EXPECT_EQ(base::Version("1.3.10"), item->code->runtime);
+}
+
+TEST(SumoAppcastParserTest, AFeedOfAnOlderReleaseNamesNoCode) {
+  const char kXml[] = R"(
+<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+  <channel>
+    <item>
+      <sparkle:version>1.0.0</sparkle:version>
+      <enclosure url="https://example.com/windows.zip" />
+    </item>
+  </channel>
+</rss>)";
+  const auto item = SumoAppcastParser::ParseLatestItem(kXml);
+  ASSERT_TRUE(item.has_value());
+  EXPECT_FALSE(item->code.has_value());
+}
+
+TEST(SumoAppcastParserTest, HandlesWhitespaceInVersion) {
+  const char kWhitespaceXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel>
+        <item>
+          <sparkle:version>  1.2.3  </sparkle:version>
+          <enclosure url="https://example.com/download.zip"
+                     sparkle:os="macos" sparkle:arch="arm64"
+                     sparkle:edSignature="sig" length="100"/>
+        </item>
+      </channel>
+    </rss>
+  )";
+
+  auto item = SumoAppcastParser::ParseLatestItem(kWhitespaceXml);
+
+  // base::Version doesn't handle leading/trailing whitespace, so the version
+  // is invalid and the item is rejected (items with invalid versions are
+  // skipped by the parser)
+  EXPECT_FALSE(item.has_value());
+}
+
+TEST(SumoAppcastParserTest, HandlesZeroLengthEnclosure) {
+  const char kZeroLengthXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel>
+        <item>
+          <sparkle:version>1.0.0</sparkle:version>
+          <enclosure url="https://example.com/download.zip"
+                     sparkle:os="macos" sparkle:arch="arm64"
+                     sparkle:edSignature="sig" length="0"/>
+        </item>
+      </channel>
+    </rss>
+  )";
+
+  auto item = SumoAppcastParser::ParseLatestItem(kZeroLengthXml);
+
+  ASSERT_TRUE(item.has_value());
+  ASSERT_EQ(1u, item->enclosures.size());
+  EXPECT_EQ(0, item->enclosures[0].length);
+}
+
+TEST(SumoAppcastParserTest, HandlesMissingSignature) {
+  const char kNoSigXml[] = R"(
+    <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+      <channel>
+        <item>
+          <sparkle:version>1.0.0</sparkle:version>
+          <enclosure url="https://example.com/download.zip"
+                     sparkle:os="macos" sparkle:arch="arm64"
+                     length="100"/>
+        </item>
+      </channel>
+    </rss>
+  )";
+
+  auto item = SumoAppcastParser::ParseLatestItem(kNoSigXml);
+
+  ASSERT_TRUE(item.has_value());
+  ASSERT_EQ(1u, item->enclosures.size());
+  EXPECT_TRUE(item->enclosures[0].signature.empty());
+}
+
+TEST(SumoAppcastParserTest, ReadsAFeedWithoutLineBreaks) {
+  const char kOneLineXml[] =
+      "<rss><channel><item><version>1.0.0</version>"
+      "<pubDate>Mon, 21 Dec 2026 04:31:38 +0000</pubDate>"
+      "<enclosure url=\"https://example.com/a.zip\" length=\"1\"/></item>"
+      "<item><enclosure url=\"https://example.com/b.zip\" length=\"2\"/>"
+      "<version>0.9.0</version></item></channel></rss>";
+
+  const std::vector<AppcastItem> items =
+      SumoAppcastParser::ParseAllItems(kOneLineXml);
+
+  ASSERT_EQ(2u, items.size());
+  ASSERT_EQ(1u, items[0].enclosures.size());
+  EXPECT_EQ("https://example.com/a.zip", items[0].enclosures[0].url);
+  EXPECT_FALSE(items[0].pub_date.is_null());
+  EXPECT_EQ("0.9.0", items[1].version.GetString());
+}
+
+}  // namespace
+}  // namespace sumo_server
