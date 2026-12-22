diff --git a/chrome/browser/sumo/core/sumo_launch_keys_unittest.cc b/chrome/browser/sumo/core/sumo_launch_keys_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..b32ceb8a76ce1a61592702658cb0d35899f04b87
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_launch_keys_unittest.cc
@@ -0,0 +1,87 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/sumo/core/sumo_launch_keys.h"
+
+#include <set>
+#include <string>
+
+#include "base/strings/string_util.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "testing/gtest/include/gtest/gtest.h"
+
+namespace sumo_keys {
+namespace {
+
+bool IsLowerHex(const std::string& s) {
+  for (char c : s) {
+    if (!base::IsHexDigit(c) || base::IsAsciiUpper(c)) {
+      return false;
+    }
+  }
+  return true;
+}
+
+TEST(SumoLaunchKeysTest, TheLaunchKeyIs64HexAndTheSameAllLaunch) {
+  const std::string& key = LaunchKey();
+  EXPECT_EQ(64u, key.size());
+  EXPECT_TRUE(IsLowerHex(key));
+  EXPECT_EQ(&key, &LaunchKey());
+  EXPECT_EQ(key, LaunchKey());
+}
+
+TEST(SumoLaunchKeysTest, TheMcpPortKeyIsItsOwnSecret) {
+  const std::string& key = McpPortKey();
+  EXPECT_EQ(64u, key.size());
+  EXPECT_TRUE(IsLowerHex(key));
+  EXPECT_NE(key, LaunchKey());
+  EXPECT_EQ(key, McpPortKey());
+}
+
+TEST(SumoLaunchKeysTest, ThePrivateCdpPathIsABrowserPathWithItsOwnSecret) {
+  const std::string& path = PrivateCdpPath();
+  const std::string prefix = "/devtools/browser/";
+  ASSERT_TRUE(path.starts_with(prefix));
+  const std::string secret = path.substr(prefix.size());
+  EXPECT_EQ(64u, secret.size());
+  EXPECT_TRUE(IsLowerHex(secret));
+  EXPECT_NE(secret, LaunchKey());
+  EXPECT_EQ(path, PrivateCdpPath());
+}
+
+TEST(SumoLaunchKeysTest, McpKeysHaveTheirFormAndAreNeverTheSame) {
+  std::set<std::string> seen;
+  for (int i = 0; i < 64; ++i) {
+    const std::string key = MakeMcpKey();
+    EXPECT_EQ(48u, key.size());
+    EXPECT_TRUE(IsValidMcpKey(key)) << key;
+    seen.insert(key);
+  }
+  EXPECT_EQ(64u, seen.size());
+}
+
+TEST(SumoLaunchKeysTest, OnlyTheMcpKeysFormIsValid) {
+  const std::string good = "sumo_" + std::string(43, 'A');
+  EXPECT_TRUE(IsValidMcpKey(good));
+  EXPECT_FALSE(IsValidMcpKey(""));
+  EXPECT_FALSE(IsValidMcpKey("sumo_"));
+  EXPECT_FALSE(IsValidMcpKey("sumo_" + std::string(42, 'A')));
+  EXPECT_FALSE(IsValidMcpKey("sumo_" + std::string(44, 'A')));
+  EXPECT_FALSE(IsValidMcpKey("Sumo_" + std::string(43, 'A')));
+  EXPECT_FALSE(IsValidMcpKey("sumo_" + std::string(42, 'A') + "="));
+  EXPECT_FALSE(IsValidMcpKey("sumo_" + std::string(42, 'A') + "+"));
+  EXPECT_FALSE(IsValidMcpKey("sumo_" + std::string(42, 'A') + " "));
+  EXPECT_FALSE(IsValidMcpKey(LaunchKey()));
+}
+
+// Only Sumo's agent reads the launch key (chrome.sumo). Upstream's extension
+// IDs are not Sumo's: it does not hold their keys.
+TEST(SumoLaunchKeys, OnlyTheAgentExtensionIsSumos) {
+  constexpr char kUpstreamBugReporter[] = "adlpneommgkgeanpaekgoaolcpncohkf";
+  EXPECT_TRUE(sumo::IsAgentExtension(sumo::kAgentExtensionId));
+  EXPECT_FALSE(sumo::IsAgentExtension(kUpstreamBugReporter));
+  EXPECT_FALSE(sumo::IsAgentExtension(""));
+}
+
+}  // namespace
+}  // namespace sumo_keys
