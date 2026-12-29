diff --git a/chrome/browser/sumo/server/sumo_server_config.h b/chrome/browser/sumo/server/sumo_server_config.h
new file mode 100644
index 0000000000000000000000000000000000000000..314861a356428f10d18fb48d613d8c4c97917e66
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_config.h
@@ -0,0 +1,159 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_CONFIG_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_CONFIG_H_
+
+#include <map>
+#include <string>
+#include <string_view>
+
+#include "base/files/file_path.h"
+#include "base/values.h"
+#include "chrome/browser/sumo/core/sumo_product.h"
+
+namespace sumo {
+
+struct ServerLaunchConfig;
+
+// The server program's first argument, naming packed code to run in place of
+// its own (CODE_FLAG in the server's installed-program.ts).
+inline constexpr char kServerCodeSwitch[] = "code";
+
+struct ManagedServerDescriptor {
+  // OTA contract consumed by SumoServerUpdater so a single updater can
+  // serve every sidecar product. Grouped into a nested struct to keep the
+  // descriptor under the chromium-style implicit-ctor weight limit (>=10
+  // trivial fields would force an out-of-line ctor, which a constexpr
+  // aggregate cannot have).
+  struct UpdaterConfig {
+    // Subdirectory under .sumo holding this product's OTA state
+    // (current_version file + versions/). Empty keeps the legacy Sumo
+    // layout directly under .sumo for backward compatibility.
+    base::FilePath::StringViewType state_dir;
+    // Stable and alpha appcast feeds.
+    std::string_view appcast_url;
+    std::string_view alpha_appcast_url;
+    // Server endpoint returning {can_update} that gates a hot-swap. Empty skips
+    // the readiness fetch and restarts right after verification.
+    std::string_view readiness_path;
+  };
+
+  Product product;
+  std::string_view log_name;
+  base::FilePath::StringViewType bundle_dir;
+  base::FilePath::StringViewType binary_name;
+  base::FilePath::StringViewType config_file_name;
+  std::string_view health_path;
+  // Whether the manager starts an updater for this product at all.
+  bool enable_updater;
+  UpdaterConfig updater;
+};
+
+const ManagedServerDescriptor& GetSumoServerDescriptor();
+
+// Returns the descriptor of the server this build manages.
+const ManagedServerDescriptor& GetManagedServerDescriptor();
+
+// Builds the JSON config expected by the selected server product.
+base::DictValue BuildServerConfigJson(
+    const ServerLaunchConfig& config,
+    const base::FilePath& actual_resources_dir);
+
+// Port assignments for all server endpoints.
+// This is the single source of truth for port configuration.
+struct ServerPorts {
+  int cdp = 0;
+  int server = 0;  // ephemeral backend port for sidecar (was "mcp")
+  int proxy = 0;   // stable MCP proxy port bound by Chromium
+
+  bool operator==(const ServerPorts&) const = default;
+
+  // Returns true if all ports are assigned (non-zero).
+  bool IsValid() const;
+
+  // Returns a debug string for logging.
+  std::string DebugString() const;
+};
+
+// Filesystem paths needed to launch the server.
+// Computed fresh before each launch since the updater can change paths.
+struct ServerPaths {
+  ServerPaths();
+  ServerPaths(const ServerPaths&);
+  ServerPaths& operator=(const ServerPaths&);
+  ServerPaths(ServerPaths&&);
+  ServerPaths& operator=(ServerPaths&&);
+  ~ServerPaths();
+
+  // Primary binary path.
+  base::FilePath exe;
+
+  // The packed code `exe` runs instead of its own (an update). Empty: its own.
+  base::FilePath code;
+
+  // Bundled binary path (always available as fallback).
+  base::FilePath fallback_exe;
+
+  // Primary resources directory.
+  base::FilePath resources;
+
+  // Bundled resources directory (fallback).
+  base::FilePath fallback_resources;
+
+  // Runtime data directory (~/.sumo or equivalent).
+  base::FilePath execution;
+
+  // The assistant's own data: chats, providers, sign-ins.
+  base::FilePath state;
+
+  // Returns true if required paths are set.
+  bool IsValid() const;
+
+  // Returns a debug string for logging.
+  std::string DebugString() const;
+};
+
+// Identity and versioning info written to the server config JSON.
+struct ServerIdentity {
+  std::string sumo_version;
+  std::string chromium_version;
+
+  // Returns a debug string for logging.
+  std::string DebugString() const;
+};
+
+// Complete configuration for a single server launch.
+// Assembled fresh before each ProcessController::Launch() call.
+struct ServerLaunchConfig {
+  ServerLaunchConfig();
+  ServerLaunchConfig(const ServerLaunchConfig&);
+  ServerLaunchConfig& operator=(const ServerLaunchConfig&);
+  ServerLaunchConfig(ServerLaunchConfig&&);
+  ServerLaunchConfig& operator=(ServerLaunchConfig&&);
+  ~ServerLaunchConfig();
+
+  std::string log_name;
+  base::FilePath::StringType config_file_name;
+  std::string health_path;
+  bool enable_updater = true;
+
+  ServerPorts ports;
+  ServerPaths paths;
+  ServerIdentity identity;
+  // Variables added to the server's environment: its keys (SUMO_LAUNCH_KEY,
+  // SUMO_MCP_KEY, SUMO_CDP_PATH). Secrets: never in config.json, never
+  // logged (DebugString names only the variables).
+  std::map<std::string, std::string> environment;
+
+  // Returns true if the config is valid for launching.
+  bool IsValid() const;
+
+  // Returns a debug string for logging.
+  std::string DebugString() const;
+};
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_CONFIG_H_
