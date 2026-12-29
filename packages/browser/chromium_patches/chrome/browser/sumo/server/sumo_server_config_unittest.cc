diff --git a/chrome/browser/sumo/server/sumo_server_config_unittest.cc b/chrome/browser/sumo/server/sumo_server_config_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..ee514617b71c2a585cd5cf6f1aa2f7a1b34773f5
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_config_unittest.cc
@@ -0,0 +1,153 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_config.h"
+
+#include "base/json/json_writer.h"
+
+#include <string_view>
+
+#include "chrome/browser/sumo/server/sumo_server_update_policy.h"
+#include "chrome/browser/sumo_update/sumo_update_config.h"
+#include "testing/gtest/include/gtest/gtest.h"
+
+namespace sumo {
+namespace {
+
+base::FilePath::StringType ToPathString(base::FilePath::StringViewType value) {
+  return base::FilePath::StringType(value.begin(), value.end());
+}
+
+ServerLaunchConfig BuildLaunchConfig() {
+  ServerLaunchConfig config;
+  config.config_file_name = FILE_PATH_LITERAL("config.json");
+  config.health_path = "/system/health";
+  config.log_name = "test server";
+  config.enable_updater = true;
+
+  config.ports.cdp = 9222;
+  config.ports.server = 9230;
+  config.ports.proxy = 9250;
+
+  config.paths.exe = base::FilePath(FILE_PATH_LITERAL("server"));
+  config.paths.execution = base::FilePath(FILE_PATH_LITERAL("execution"));
+  config.paths.state = base::FilePath(FILE_PATH_LITERAL("state"));
+
+  config.identity.sumo_version = "1.2.3";
+  config.identity.chromium_version = "140.0.0.0";
+  config.environment["SUMO_LAUNCH_KEY"] = std::string(64, 'a');
+  config.environment["SUMO_MCP_KEY"] = "sumo_" + std::string(43, 'k');
+  config.environment["SUMO_CDP_PATH"] =
+      "/devtools/browser/" + std::string(64, 'c');
+
+  return config;
+}
+
+TEST(SumoServerConfigTest, SumoDescriptorMatchesLegacyServer) {
+  const ManagedServerDescriptor& descriptor = GetSumoServerDescriptor();
+
+  EXPECT_EQ(Product::kSumo, descriptor.product);
+  EXPECT_EQ(std::string_view("Sumo server"), descriptor.log_name);
+  EXPECT_EQ(base::FilePath::StringType(FILE_PATH_LITERAL("SumoServer")),
+            ToPathString(descriptor.bundle_dir));
+  EXPECT_EQ(base::FilePath::StringType(FILE_PATH_LITERAL("sumo_server")),
+            ToPathString(descriptor.binary_name));
+  EXPECT_EQ(base::FilePath::StringType(FILE_PATH_LITERAL("config.json")),
+            ToPathString(descriptor.config_file_name));
+  EXPECT_EQ(std::string_view("/system/health"), descriptor.health_path);
+  // The engine updates where the browser does; the feed is Sumo's own, or none
+  // in a build from the source.
+  EXPECT_EQ(sumo_server::ServerUpdatesAllowed(), descriptor.enable_updater);
+
+  // Empty state dir preserves the legacy .sumo/current_version layout.
+  EXPECT_TRUE(descriptor.updater.state_dir.empty());
+#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
+  EXPECT_EQ(std::string_view(sumo_update::kServerFeedUrl),
+            descriptor.updater.appcast_url);
+#else
+  EXPECT_TRUE(descriptor.updater.appcast_url.empty());
+#endif
+  EXPECT_EQ(descriptor.updater.appcast_url,
+            descriptor.updater.alpha_appcast_url);
+  EXPECT_EQ(std::string_view("/status"), descriptor.updater.readiness_path);
+}
+
+TEST(SumoServerConfigTest, ManagedDescriptorIsTheSumoServer) {
+  EXPECT_EQ(&GetSumoServerDescriptor(), &GetManagedServerDescriptor());
+}
+
+TEST(SumoServerConfigTest, ServerConfigJsonHasUnifiedShape) {
+  ServerLaunchConfig config = BuildLaunchConfig();
+  base::FilePath resources(FILE_PATH_LITERAL("resources"));
+
+  base::DictValue root = BuildServerConfigJson(config, resources);
+
+  const base::DictValue* ports = root.FindDict("ports");
+  ASSERT_NE(nullptr, ports);
+  ASSERT_TRUE(ports->FindInt("cdp").has_value());
+  EXPECT_EQ(9222, ports->FindInt("cdp").value());
+  ASSERT_TRUE(ports->FindInt("server").has_value());
+  EXPECT_EQ(9230, ports->FindInt("server").value());
+  ASSERT_TRUE(ports->FindInt("proxy").has_value());
+  EXPECT_EQ(9250, ports->FindInt("proxy").value());
+
+  const base::DictValue* directories = root.FindDict("directories");
+  ASSERT_NE(nullptr, directories);
+  ASSERT_NE(nullptr, directories->FindString("resources"));
+  EXPECT_EQ(resources.AsUTF8Unsafe(), *directories->FindString("resources"));
+  ASSERT_NE(nullptr, directories->FindString("execution"));
+  EXPECT_EQ(config.paths.execution.AsUTF8Unsafe(),
+            *directories->FindString("execution"));
+
+  // No allow_remote flag: nothing listens off 127.0.0.1.
+  EXPECT_EQ(nullptr, root.FindDict("flags"));
+
+  const base::DictValue* instance = root.FindDict("instance");
+  ASSERT_NE(nullptr, instance);
+  EXPECT_EQ(nullptr, instance->FindString("install_id"));
+  ASSERT_NE(nullptr, instance->FindString("sumo_version"));
+  EXPECT_EQ("1.2.3", *instance->FindString("sumo_version"));
+  ASSERT_NE(nullptr, instance->FindString("chromium_version"));
+  EXPECT_EQ("140.0.0.0", *instance->FindString("chromium_version"));
+}
+
+// The server reads these runtime keys: ports.proxy, directories.execution
+// and instance must stay present.
+TEST(SumoServerConfigTest, ServerConfigJsonIncludesSharedRuntimeKeys) {
+  ServerLaunchConfig config = BuildLaunchConfig();
+  base::FilePath resources(FILE_PATH_LITERAL("resources"));
+
+  base::DictValue root = BuildServerConfigJson(config, resources);
+
+  const base::DictValue* ports = root.FindDict("ports");
+  ASSERT_NE(nullptr, ports);
+  EXPECT_TRUE(ports->FindInt("proxy").has_value());
+
+  const base::DictValue* directories = root.FindDict("directories");
+  ASSERT_NE(nullptr, directories);
+  EXPECT_NE(nullptr, directories->FindString("execution"));
+  ASSERT_NE(nullptr, directories->FindString("state"));
+  EXPECT_EQ("state", *directories->FindString("state"));
+
+  EXPECT_NE(nullptr, root.FindDict("instance"));
+}
+
+// The server's keys go in its environment only: never in config.json, never
+// in the launch log line.
+TEST(SumoServerConfigTest, KeysAreNeverInTheConfigFileOrTheLog) {
+  ServerLaunchConfig config = BuildLaunchConfig();
+  base::DictValue root =
+      BuildServerConfigJson(config, base::FilePath(FILE_PATH_LITERAL("r")));
+  std::string json;
+  ASSERT_TRUE(base::JSONWriter::Write(root, &json));
+  const std::string debug = config.DebugString();
+  for (const auto& [name, value] : config.environment) {
+    EXPECT_EQ(std::string::npos, json.find(value)) << name;
+    EXPECT_EQ(std::string::npos, debug.find(value)) << name;
+    EXPECT_NE(std::string::npos, debug.find(name)) << name;
+  }
+}
+
+}  // namespace
+}  // namespace sumo
