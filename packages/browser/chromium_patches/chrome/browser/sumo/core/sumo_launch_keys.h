diff --git a/chrome/browser/sumo/core/sumo_launch_keys.h b/chrome/browser/sumo/core/sumo_launch_keys.h
new file mode 100644
index 0000000000000000000000000000000000000000..718f8811a71d060b4215f6286631cd612f17c522
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_launch_keys.h
@@ -0,0 +1,44 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#ifndef CHROME_BROWSER_SUMO_CORE_SUMO_LAUNCH_KEYS_H_
+#define CHROME_BROWSER_SUMO_CORE_SUMO_LAUNCH_KEYS_H_
+
+#include <string>
+#include <string_view>
+
+// The keys behind Sumo's local ports (release-plan §1 "Ports and keys").
+namespace sumo_keys {
+
+// The agent server takes only Sumo's own parts: this key, made once per
+// browser launch (64 lowercase hex characters), goes to the agent server, the
+// extension (chrome.sumo.getPref) and SumoLink. Kept in memory, never written
+// to disk; the same for every server restart of this launch.
+const std::string& LaunchKey();
+
+// The pref name chrome.sumo.getPref answers with LaunchKey() (no pref holds it).
+inline constexpr char kLaunchKeyPrefName[] = "sumo.server.launch_key";
+
+// The header every request to the agent server carries LaunchKey() in.
+inline constexpr char kLaunchKeyHeader[] = "X-Sumo-Key";
+
+// The agent server serves /mcp to the MCP port alone: the port adds this
+// second per-launch key (64 hex) in kMcpPortKeyHeader. Only the browser and
+// the agent server hold it (not the extension, not SumoLink).
+const std::string& McpPortKey();
+inline constexpr char kMcpPortKeyHeader[] = "X-Sumo-Mcp-Port";
+
+// The browser target's path on Sumo's private DevTools server,
+// "/devtools/browser/<64 hex>": the only thing that server answers, given to
+// the agent server alone. Made once per launch, in memory only.
+const std::string& PrivateCdpPath();
+
+// A new key for the MCP port: "sumo_" + 43 base64url characters (32 bytes).
+std::string MakeMcpKey();
+
+// Whether `key` has MakeMcpKey()'s form.
+bool IsValidMcpKey(std::string_view key);
+
+}  // namespace sumo_keys
+
+#endif  // CHROME_BROWSER_SUMO_CORE_SUMO_LAUNCH_KEYS_H_
