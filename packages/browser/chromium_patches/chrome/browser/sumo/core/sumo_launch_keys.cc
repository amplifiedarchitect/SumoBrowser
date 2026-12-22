diff --git a/chrome/browser/sumo/core/sumo_launch_keys.cc b/chrome/browser/sumo/core/sumo_launch_keys.cc
new file mode 100644
index 0000000000000000000000000000000000000000..944826ae9089d3bb00000247335b256266ab88c3
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_launch_keys.cc
@@ -0,0 +1,70 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/sumo/core/sumo_launch_keys.h"
+
+#include <array>
+#include <cstdint>
+
+#include "base/base64url.h"
+#include "base/no_destructor.h"
+#include "base/rand_util.h"
+#include "base/strings/string_number_conversions.h"
+#include "base/strings/string_util.h"
+
+namespace sumo_keys {
+
+namespace {
+
+constexpr char kMcpKeyPrefix[] = "sumo_";
+constexpr size_t kMcpKeyBase64Length = 43;  // 32 bytes, base64url, no padding
+
+std::string RandomHex32() {
+  std::array<uint8_t, 32> bytes;
+  base::RandBytes(bytes);
+  return base::ToLowerASCII(base::HexEncode(bytes));
+}
+
+}  // namespace
+
+const std::string& LaunchKey() {
+  static const base::NoDestructor<std::string> key(RandomHex32());
+  return *key;
+}
+
+const std::string& McpPortKey() {
+  static const base::NoDestructor<std::string> key(RandomHex32());
+  return *key;
+}
+
+const std::string& PrivateCdpPath() {
+  static const base::NoDestructor<std::string> path("/devtools/browser/" +
+                                                    RandomHex32());
+  return *path;
+}
+
+std::string MakeMcpKey() {
+  std::array<uint8_t, 32> bytes;
+  base::RandBytes(bytes);
+  return kMcpKeyPrefix +
+         base::Base64UrlEncode(bytes,
+                               base::Base64UrlEncodePolicy::OMIT_PADDING);
+}
+
+bool IsValidMcpKey(std::string_view key) {
+  if (!key.starts_with(kMcpKeyPrefix)) {
+    return false;
+  }
+  std::string_view rest = key.substr(sizeof(kMcpKeyPrefix) - 1);
+  if (rest.size() != kMcpKeyBase64Length) {
+    return false;
+  }
+  for (char c : rest) {
+    if (!base::IsAsciiAlphaNumeric(c) && c != '-' && c != '_') {
+      return false;
+    }
+  }
+  return true;
+}
+
+}  // namespace sumo_keys
