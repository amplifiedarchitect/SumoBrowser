diff --git a/chrome/browser/sumo/server/sumo_server_update_policy_unittest.cc b/chrome/browser/sumo/server/sumo_server_update_policy_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..262f777b056dd7097556ed8820abf186e4f57486
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_update_policy_unittest.cc
@@ -0,0 +1,162 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/sumo/server/sumo_server_update_policy.h"
+
+#include <array>
+#include <optional>
+#include <string>
+#include <string_view>
+
+#include "base/base64.h"
+#include "base/containers/span.h"
+#include "base/files/file_path.h"
+#include "base/files/file_util.h"
+#include "base/files/scoped_temp_dir.h"
+#include "base/version.h"
+#include "chrome/browser/sumo/server/sumo_appcast_parser.h"
+#include "chrome/browser/sumo_update/sumo_update_config.h"
+#include "testing/gtest/include/gtest/gtest.h"
+#include "third_party/boringssl/src/include/openssl/curve25519.h"
+
+namespace sumo_server {
+namespace {
+
+struct TestKey {
+  TestKey() { ED25519_keypair(public_key.data(), private_key.data()); }
+
+  std::string PublicBase64() const { return base::Base64Encode(public_key); }
+
+  std::string Sign(std::string_view data) const {
+    std::array<uint8_t, ED25519_SIGNATURE_LEN> signature;
+    const base::span<const uint8_t> bytes = base::as_byte_span(data);
+    EXPECT_EQ(1, ED25519_sign(signature.data(), bytes.data(), bytes.size(),
+                              private_key.data()));
+    return base::Base64Encode(signature);
+  }
+
+  std::array<uint8_t, ED25519_PUBLIC_KEY_LEN> public_key;
+  std::array<uint8_t, ED25519_PRIVATE_KEY_LEN> private_key;
+};
+
+std::optional<AppcastItem> ItemWith(std::string_view extra) {
+  return SumoAppcastParser::ParseLatestItem(
+      std::string(
+          R"(<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle"
+               xmlns:sumo="urn:sumo:update">
+             <channel><item>
+             <sparkle:version>0.0.216</sparkle:version>
+             )") +
+      std::string(extra) +
+      R"(
+         <enclosure url="https://example.com/engine.zip" sparkle:os="windows"
+           sparkle:arch="x86_64" sparkle:edSignature="s" length="1"/>
+         </item></channel></rss>)");
+}
+
+TEST(SumoServerUpdatePolicyTest, OnlyAnOfficialInstallOutsideTheStoreUpdates) {
+  EXPECT_TRUE(ServerUpdatesAllowed(/*updates_enabled=*/true,
+                                   /*store_install=*/false));
+  EXPECT_FALSE(ServerUpdatesAllowed(true, true));
+  EXPECT_FALSE(ServerUpdatesAllowed(false, false));
+  EXPECT_FALSE(ServerUpdatesAllowed(false, true));
+  // This binary is not a Store package, so it follows the build.
+  EXPECT_EQ(sumo_update::UpdatesEnabled(), ServerUpdatesAllowed());
+}
+
+class SumoServerUpdateSignatureTest : public testing::Test {
+ public:
+  void SetUp() override {
+    ASSERT_TRUE(dir_.CreateUniqueTempDir());
+    archive_ = dir_.GetPath().AppendASCII("engine.zip");
+    ASSERT_TRUE(base::WriteFile(archive_, kData));
+  }
+
+ protected:
+  static constexpr std::string_view kData = "the engine's archive";
+
+  base::ScopedTempDir dir_;
+  base::FilePath archive_;
+};
+
+TEST_F(SumoServerUpdateSignatureTest, AcceptsOnlyTheKeysOwnSignature) {
+  const TestKey ours;
+  const TestKey other;
+  EXPECT_TRUE(
+      VerifyArchiveSignature(archive_, ours.Sign(kData), ours.PublicBase64()));
+  EXPECT_FALSE(
+      VerifyArchiveSignature(archive_, other.Sign(kData), ours.PublicBase64()));
+}
+
+TEST_F(SumoServerUpdateSignatureTest, RefusesAChangedArchive) {
+  const TestKey ours;
+  const std::string signature = ours.Sign(kData);
+  ASSERT_TRUE(base::WriteFile(archive_, "the engine's archivE"));
+  EXPECT_FALSE(
+      VerifyArchiveSignature(archive_, signature, ours.PublicBase64()));
+}
+
+TEST_F(SumoServerUpdateSignatureTest, RefusesAMissingSignatureKeyOrFile) {
+  const TestKey ours;
+  const std::string signature = ours.Sign(kData);
+  EXPECT_FALSE(VerifyArchiveSignature(archive_, "", ours.PublicBase64()));
+  EXPECT_FALSE(VerifyArchiveSignature(archive_, "%%", ours.PublicBase64()));
+  EXPECT_FALSE(VerifyArchiveSignature(archive_, signature, ""));
+  EXPECT_FALSE(VerifyArchiveSignature(dir_.GetPath().AppendASCII("none.zip"),
+                                      signature, ours.PublicBase64()));
+}
+
+// The key the updater passes (sumo_update::PublicKey()): Sumo's in an official
+// build, none in a build from the source. Either way nobody else's key signs an
+// update this browser takes.
+TEST_F(SumoServerUpdateSignatureTest, ThisBuildsKeyRefusesAnotherSigner) {
+  const TestKey other;
+  EXPECT_EQ(sumo_update::UpdatesEnabled(), !sumo_update::PublicKey().empty());
+  EXPECT_FALSE(VerifyArchiveSignature(archive_, other.Sign(kData),
+                                      sumo_update::PublicKey()));
+}
+
+TEST(SumoServerMinimumBrowserTest, SkipsAnUpdateThatNeedsANewerSumo) {
+  const std::optional<AppcastItem> item = ItemWith(
+      "<sumo:minimumBrowserVersion>160.6.8195.35</sumo:minimumBrowserVersion>");
+  ASSERT_TRUE(item.has_value());
+  EXPECT_FALSE(SupportsBrowser(*item, base::Version("160.5.8195.35")));
+  EXPECT_TRUE(SupportsBrowser(*item, base::Version("160.6.8195.35")));
+  EXPECT_TRUE(SupportsBrowser(*item, base::Version("160.10.8195.35")));
+  EXPECT_TRUE(SupportsBrowser(*item, base::Version("161.0.8300.1")));
+  EXPECT_FALSE(SupportsBrowser(*item, base::Version()));
+}
+
+TEST(SumoServerMinimumBrowserTest, NoLimitMeansEveryBrowser) {
+  const std::optional<AppcastItem> item = ItemWith("");
+  ASSERT_TRUE(item.has_value());
+  EXPECT_FALSE(item->min_browser_version.has_value());
+  EXPECT_TRUE(SupportsBrowser(*item, base::Version("160.5.8195.35")));
+}
+
+TEST(SumoServerMinimumBrowserTest, AnUnreadableLimitRefusesTheUpdate) {
+  for (std::string_view text :
+       {"<sumo:minimumBrowserVersion>soon</sumo:minimumBrowserVersion>",
+        "<sumo:minimumBrowserVersion></sumo:minimumBrowserVersion>",
+        "<sumo:minimumBrowserVersion/>"}) {
+    const std::optional<AppcastItem> item = ItemWith(text);
+    ASSERT_TRUE(item.has_value()) << text;
+    EXPECT_FALSE(SupportsBrowser(*item, base::Version("160.5.8195.35")))
+        << text;
+  }
+}
+
+TEST(SumoServerRuntimeTest, CodeWaitsForTheRuntimeItNeeds) {
+  AppcastEnclosure code;
+  code.runtime = base::Version("1.3.10");
+  EXPECT_FALSE(SupportsRuntime(code, base::Version("1.3.9")));
+  EXPECT_TRUE(SupportsRuntime(code, base::Version("1.3.10")));
+  EXPECT_TRUE(SupportsRuntime(code, base::Version("1.4.0")));
+  // Unknown is never enough.
+  EXPECT_FALSE(SupportsRuntime(code, base::Version()));
+  code.runtime = base::Version();
+  EXPECT_FALSE(SupportsRuntime(code, base::Version("1.3.10")));
+}
+
+}  // namespace
+}  // namespace sumo_server
