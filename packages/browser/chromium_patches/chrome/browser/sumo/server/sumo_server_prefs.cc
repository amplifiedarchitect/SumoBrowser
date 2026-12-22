diff --git a/chrome/browser/sumo/server/sumo_server_prefs.cc b/chrome/browser/sumo/server/sumo_server_prefs.cc
new file mode 100644
index 0000000000000000000000000000000000000000..02f5622527631f674095bc94734974b82b1e29a7
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_prefs.cc
@@ -0,0 +1,47 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_prefs.h"
+
+#include "components/prefs/pref_registry_simple.h"
+
+namespace sumo_server {
+
+// CDP server port
+const char kCDPServerPort[] = "sumo.server.cdp_port";
+
+// Stable MCP proxy port
+const char kProxyPort[] = "sumo.server.proxy_port";
+
+// Stable HTTPS MCP proxy port
+
+// Sidecar backend server port
+const char kServerPort[] = "sumo.server.server_port";
+
+// Allow remote connections to MCP server (security setting)
+const char kMCPKey[] = "sumo.server.mcp_key";
+
+// Whether server restart has been requested (auto-reset after restart)
+const char kRestartServerRequested[] = "sumo.server.restart_requested";
+
+// Current active sumo-server version (for observability)
+const char kServerVersion[] = "sumo.server.version";
+
+// DEPRECATED prefs (kept for migration)
+const char kMCPServerPort[] = "sumo.server.mcp_port";
+const char kMCPServerEnabled[] = "sumo.server.mcp_enabled";
+
+void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
+  registry->RegisterIntegerPref(kCDPServerPort, kDefaultCDPPort);
+  registry->RegisterIntegerPref(kProxyPort, kDefaultProxyPort);
+  registry->RegisterIntegerPref(kServerPort, kDefaultServerPort);
+  registry->RegisterStringPref(kMCPKey, std::string());
+  registry->RegisterBooleanPref(kRestartServerRequested, false);
+  registry->RegisterStringPref(kServerVersion, std::string());
+
+  // Deprecated prefs: register for migration reads
+  registry->RegisterIntegerPref(kMCPServerPort, 0);
+}
+
+}  // namespace sumo_server
