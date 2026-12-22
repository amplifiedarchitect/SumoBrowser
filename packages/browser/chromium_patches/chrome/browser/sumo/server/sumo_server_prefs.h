diff --git a/chrome/browser/sumo/server/sumo_server_prefs.h b/chrome/browser/sumo/server/sumo_server_prefs.h
new file mode 100644
index 0000000000000000000000000000000000000000..8e67eaeb30f8261d9627eea7e9589ceedc8cefd3
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_prefs.h
@@ -0,0 +1,38 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_PREFS_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_PREFS_H_
+
+
+class PrefRegistrySimple;
+
+namespace sumo_server {
+
+// Default ports for the baked server product.
+inline constexpr int kDefaultCDPPort = 9100;
+inline constexpr int kDefaultProxyPort = 9000;
+inline constexpr int kDefaultServerPort = 9200;
+
+// Preference keys for Sumo server configuration
+extern const char kCDPServerPort[];
+extern const char kProxyPort[];
+extern const char kServerPort[];
+// The MCP port's key (Settings > MCP: Copy, New key). Made at first run; an
+// empty or malformed value is replaced by a new key, so clearing it is how
+// the extension asks for a new one.
+extern const char kMCPKey[];
+extern const char kRestartServerRequested[];
+extern const char kServerVersion[];
+
+// Deprecated prefs (kept for migration, will be removed in future)
+extern const char kMCPServerPort[];     // DEPRECATED: migrated to kProxyPort
+extern const char kMCPServerEnabled[];  // DEPRECATED: no longer used
+
+// Registers Sumo server preferences in Local State (browser-wide prefs)
+void RegisterLocalStatePrefs(PrefRegistrySimple* registry);
+
+}  // namespace sumo_server
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_PREFS_H_
