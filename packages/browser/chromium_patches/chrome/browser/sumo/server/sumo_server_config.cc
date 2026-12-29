diff --git a/chrome/browser/sumo/server/sumo_server_config.cc b/chrome/browser/sumo/server/sumo_server_config.cc
new file mode 100644
index 0000000000000000000000000000000000000000..d4fc58e0cd8f0356655ed3760c44faf7d9d73c0c
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_config.cc
@@ -0,0 +1,175 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_config.h"
+
+#include "base/strings/stringprintf.h"
+#include "chrome/browser/sumo/core/sumo_product.h"
+#include "chrome/browser/sumo/server/sumo_server_update_policy.h"
+#include "chrome/browser/sumo_update/sumo_update_config.h"
+
+namespace sumo {
+namespace {
+
+// Stable and alpha read the same feed. A build from the source has none.
+#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
+constexpr std::string_view kServerFeedUrl = sumo_update::kServerFeedUrl;
+#else
+constexpr std::string_view kServerFeedUrl;
+#endif
+
+}  // namespace
+
+const ManagedServerDescriptor& GetSumoServerDescriptor() {
+  static const ManagedServerDescriptor descriptor = {
+      Product::kSumo,
+      "Sumo server",
+      FILE_PATH_LITERAL("SumoServer"),
+      FILE_PATH_LITERAL("sumo_server"),
+      FILE_PATH_LITERAL("config.json"),
+      "/system/health",
+      // Sumo's own releases, signed with Sumo's update key.
+      sumo_server::ServerUpdatesAllowed(),
+      {
+          // Empty state dir keeps the legacy .sumo/current_version layout.
+          FILE_PATH_LITERAL(""),
+          kServerFeedUrl,
+          kServerFeedUrl,
+          "/status",
+      },
+  };
+  return descriptor;
+}
+
+const ManagedServerDescriptor& GetManagedServerDescriptor() {
+  return GetSumoServerDescriptor();
+}
+
+// The config.json the managed server reads. The server must tolerate the full
+// key set below; it must not reject unknown keys.
+base::DictValue BuildServerConfigJson(
+    const ServerLaunchConfig& config,
+    const base::FilePath& actual_resources_dir) {
+  base::DictValue root;
+
+  base::DictValue ports_dict;
+  ports_dict.Set("cdp", config.ports.cdp);
+  ports_dict.Set("server", config.ports.server);
+  ports_dict.Set("proxy", config.ports.proxy);
+  root.Set("ports", std::move(ports_dict));
+
+  base::DictValue directories;
+  directories.Set("resources", actual_resources_dir.AsUTF8Unsafe());
+  directories.Set("execution", config.paths.execution.AsUTF8Unsafe());
+  if (!config.paths.state.empty()) {
+    directories.Set("state", config.paths.state.AsUTF8Unsafe());
+  }
+  root.Set("directories", std::move(directories));
+
+  base::DictValue instance;
+  instance.Set("sumo_version", config.identity.sumo_version);
+  instance.Set("chromium_version", config.identity.chromium_version);
+  root.Set("instance", std::move(instance));
+
+  return root;
+}
+
+bool ServerPorts::IsValid() const {
+  return cdp > 0 && server > 0 && proxy > 0;
+}
+
+std::string ServerPorts::DebugString() const {
+  return base::StringPrintf(
+      "ServerPorts{\n"
+      "  cdp=%d\n"
+      "  server=%d\n"
+      "  proxy=%d\n"
+      "}",
+      cdp, server, proxy);
+}
+
+ServerPaths::ServerPaths() = default;
+ServerPaths::ServerPaths(const ServerPaths&) = default;
+ServerPaths& ServerPaths::operator=(const ServerPaths&) = default;
+ServerPaths::ServerPaths(ServerPaths&&) = default;
+ServerPaths& ServerPaths::operator=(ServerPaths&&) = default;
+ServerPaths::~ServerPaths() = default;
+
+bool ServerPaths::IsValid() const {
+  return !exe.empty() && !execution.empty();
+}
+
+std::string ServerPaths::DebugString() const {
+  return base::StringPrintf(
+      "ServerPaths{\n"
+      "  exe=%s\n"
+      "  code=%s\n"
+      "  fallback=%s\n"
+      "  resources=%s\n"
+      "  execution=%s\n"
+      "}",
+      exe.AsUTF8Unsafe().c_str(), code.AsUTF8Unsafe().c_str(),
+      fallback_exe.AsUTF8Unsafe().c_str(), resources.AsUTF8Unsafe().c_str(),
+      execution.AsUTF8Unsafe().c_str());
+}
+
+std::string ServerIdentity::DebugString() const {
+  return base::StringPrintf(
+      "ServerIdentity{\n"
+      "  sumo=%s\n"
+      "  chromium=%s\n"
+      "}",
+      sumo_version.c_str(), chromium_version.c_str());
+}
+
+ServerLaunchConfig::ServerLaunchConfig() = default;
+ServerLaunchConfig::ServerLaunchConfig(const ServerLaunchConfig&) = default;
+ServerLaunchConfig& ServerLaunchConfig::operator=(const ServerLaunchConfig&) =
+    default;
+ServerLaunchConfig::ServerLaunchConfig(ServerLaunchConfig&&) = default;
+ServerLaunchConfig& ServerLaunchConfig::operator=(ServerLaunchConfig&&) =
+    default;
+ServerLaunchConfig::~ServerLaunchConfig() = default;
+
+bool ServerLaunchConfig::IsValid() const {
+  return ports.IsValid() && paths.IsValid() && !config_file_name.empty() &&
+         !health_path.empty();
+}
+
+namespace {
+
+// "SUMO_CDP_PATH SUMO_LAUNCH_KEY": the names only, never the values.
+std::string EnvironmentNames(const std::map<std::string, std::string>& env) {
+  std::string names;
+  for (const auto& [name, value] : env) {
+    if (!names.empty()) {
+      names += " ";
+    }
+    names += name;
+  }
+  return names.empty() ? "-" : names;
+}
+
+}  // namespace
+
+std::string ServerLaunchConfig::DebugString() const {
+  std::string config_file = base::FilePath(config_file_name).AsUTF8Unsafe();
+  return base::StringPrintf(
+      "ServerLaunchConfig{\n"
+      "  log_name=%s\n"
+      "  config_file=%s\n"
+      "  health_path=%s\n"
+      "  enable_updater=%s\n"
+      "  %s\n"
+      "  %s\n"
+      "  %s\n"
+      "  environment=%s\n"
+      "}",
+      log_name.c_str(), config_file.c_str(), health_path.c_str(),
+      enable_updater ? "true" : "false", ports.DebugString().c_str(),
+      paths.DebugString().c_str(), identity.DebugString().c_str(),
+      EnvironmentNames(environment).c_str());
+}
+
+}  // namespace sumo
