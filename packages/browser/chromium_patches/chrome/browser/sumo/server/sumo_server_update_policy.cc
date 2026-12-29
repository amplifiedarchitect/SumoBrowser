diff --git a/chrome/browser/sumo/server/sumo_server_update_policy.cc b/chrome/browser/sumo/server/sumo_server_update_policy.cc
new file mode 100644
index 0000000000000000000000000000000000000000..d78b9f2f41f7ff3ed24fd8dd5f44474f407f8b72
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_update_policy.cc
@@ -0,0 +1,78 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/sumo/server/sumo_server_update_policy.h"
+
+#include <optional>
+#include <vector>
+
+#include "base/base64.h"
+#include "base/files/file_path.h"
+#include "base/files/file_util.h"
+#include "base/logging.h"
+#include "build/build_config.h"
+#include "chrome/browser/sumo_update/sumo_update_config.h"
+#include "third_party/boringssl/src/include/openssl/curve25519.h"
+
+#if BUILDFLAG(IS_WIN)
+#include "chrome/browser/sumo_store/sumo_store.h"
+#endif
+
+namespace sumo_server {
+
+bool ServerUpdatesAllowed() {
+#if BUILDFLAG(IS_WIN)
+  const bool store_install = sumo_store::IsPackaged();
+#else
+  const bool store_install = false;
+#endif
+  return ServerUpdatesAllowed(sumo_update::UpdatesEnabled(), store_install);
+}
+
+bool ServerUpdatesAllowed(bool updates_enabled, bool store_install) {
+  return updates_enabled && !store_install;
+}
+
+bool SupportsBrowser(const AppcastItem& item, const base::Version& browser) {
+  if (!item.min_browser_version.has_value()) {
+    return true;
+  }
+  return item.min_browser_version->IsValid() && browser.IsValid() &&
+         browser >= *item.min_browser_version;
+}
+
+bool SupportsRuntime(const AppcastEnclosure& code,
+                     const base::Version& installed) {
+  return code.runtime.IsValid() && installed.IsValid() &&
+         installed >= code.runtime;
+}
+
+bool VerifyArchiveSignature(const base::FilePath& archive,
+                            std::string_view signature,
+                            std::string_view public_key) {
+  const std::optional<std::vector<uint8_t>> key =
+      base::Base64Decode(public_key);
+  if (!key || key->size() != ED25519_PUBLIC_KEY_LEN) {
+    LOG(ERROR) << "sumo: No valid update key in this build";
+    return false;
+  }
+  const std::optional<std::vector<uint8_t>> sig = base::Base64Decode(signature);
+  if (!sig || sig->size() != ED25519_SIGNATURE_LEN) {
+    LOG(ERROR) << "sumo: The update's signature is missing or malformed";
+    return false;
+  }
+  const std::optional<std::vector<uint8_t>> data =
+      base::ReadFileToBytes(archive);
+  if (!data) {
+    LOG(ERROR) << "sumo: Failed to read " << archive;
+    return false;
+  }
+  if (ED25519_verify(data->data(), data->size(), sig->data(), key->data()) !=
+      1) {
+    LOG(ERROR) << "sumo: The update is not signed with Sumo's key";
+    return false;
+  }
+  return true;
+}
+
+}  // namespace sumo_server
