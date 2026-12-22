diff --git a/chrome/browser/sumo/server/sumo_server_manager_unittest.cc b/chrome/browser/sumo/server/sumo_server_manager_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..0ddeb3b18adcaa3587487fb3b31900b3b27eb2b2
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_manager_unittest.cc
@@ -0,0 +1,475 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_manager.h"
+
+#include "chrome/browser/sumo/core/sumo_launch_keys.h"
+
+#include <memory>
+#include <set>
+
+#include "base/command_line.h"
+#include "base/functional/bind.h"
+#include "base/memory/raw_ptr.h"
+#include "base/test/scoped_command_line.h"
+#include "base/test/task_environment.h"
+#include "chrome/browser/sumo/core/sumo_switches.h"
+#include "chrome/browser/sumo/server/sumo_server_prefs.h"
+#include "chrome/browser/sumo/server/test/mock_health_checker.h"
+#include "chrome/browser/sumo/server/test/mock_process_controller.h"
+#include "chrome/browser/sumo/server/test/mock_server_state_store.h"
+#include "chrome/browser/sumo/server/test/mock_server_updater.h"
+#include "components/prefs/pref_registry_simple.h"
+#include "components/prefs/testing_pref_service.h"
+#include "content/public/common/content_switches.h"
+#include "testing/gmock/include/gmock/gmock.h"
+#include "testing/gtest/include/gtest/gtest.h"
+
+using ::testing::_;
+using ::testing::NiceMock;
+using ::testing::Return;
+
+namespace sumo {
+namespace {
+
+class SumoServerManagerTest : public testing::Test {
+ protected:
+  void SetUp() override {
+    sumo_server::RegisterLocalStatePrefs(prefs_.registry());
+
+    auto process_controller =
+        std::make_unique<NiceMock<MockProcessController>>();
+    auto state_store = std::make_unique<NiceMock<MockServerStateStore>>();
+    auto health_checker = std::make_unique<NiceMock<MockHealthChecker>>();
+    auto updater = std::make_unique<NiceMock<MockServerUpdater>>();
+
+    process_controller_ = process_controller.get();
+    state_store_ = state_store.get();
+    health_checker_ = health_checker.get();
+    updater_ = updater.get();
+
+    testing::Mock::AllowLeak(process_controller_);
+    testing::Mock::AllowLeak(state_store_);
+    testing::Mock::AllowLeak(health_checker_);
+    testing::Mock::AllowLeak(updater_);
+
+    ON_CALL(*updater_, GetBestServerBinaryPath())
+        .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/path/sumo_server"))));
+    ON_CALL(*updater_, GetBestServerResourcesPath())
+        .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/path/resources"))));
+
+    manager_ = new SumoServerManager(
+        std::move(process_controller), std::move(state_store),
+        std::move(health_checker), std::move(updater), &prefs_);
+  }
+
+  void TearDown() override {
+    if (manager_) {
+      manager_->Shutdown();
+    }
+  }
+
+  void SetupSuccessfulLaunch() {
+    ON_CALL(*process_controller_, Launch(_))
+        .WillByDefault([](const ServerLaunchConfig&) {
+          LaunchResult result;
+          result.used_fallback = false;
+          return result;
+        });
+  }
+
+  void SetupFailedLaunch() {
+    ON_CALL(*process_controller_, Launch(_))
+        .WillByDefault([](const ServerLaunchConfig&) {
+          LaunchResult result;
+          result.used_fallback = false;
+          return result;
+        });
+  }
+
+  ServerPorts MakePorts(int server_port) {
+    ServerPorts ports;
+    ports.cdp = sumo_server::kDefaultCDPPort;
+    ports.proxy = sumo_server::kDefaultProxyPort;
+    ports.server = server_port;
+    return ports;
+  }
+
+  void UseFakePortFinder(int return_port = 0) {
+    fake_port_finder_return_port_ = return_port;
+    manager_->SetPortFinderForTesting(
+        base::BindRepeating(&SumoServerManagerTest::FindPortForTesting,
+                            base::Unretained(this)));
+  }
+
+  int FindPortForTesting(int starting_port,
+                         const std::set<int>& excluded,
+                         bool allow_reuse) {
+    port_finder_call_count_++;
+    port_finder_starting_port_ = starting_port;
+    port_finder_excluded_ = excluded;
+    port_finder_allow_reuse_ = allow_reuse;
+    return fake_port_finder_return_port_ == 0 ? starting_port
+                                              : fake_port_finder_return_port_;
+  }
+
+  base::test::TaskEnvironment task_environment_{
+      base::test::TaskEnvironment::TimeSource::MOCK_TIME};
+  TestingPrefServiceSimple prefs_;
+
+  raw_ptr<MockProcessController> process_controller_ = nullptr;
+  raw_ptr<MockServerStateStore> state_store_ = nullptr;
+  raw_ptr<MockHealthChecker> health_checker_ = nullptr;
+  raw_ptr<MockServerUpdater> updater_ = nullptr;
+
+  raw_ptr<SumoServerManager> manager_ = nullptr;
+
+  int port_finder_call_count_ = 0;
+  int port_finder_starting_port_ = 0;
+  std::set<int> port_finder_excluded_;
+  bool port_finder_allow_reuse_ = false;
+  int fake_port_finder_return_port_ = 0;
+};
+
+// =============================================================================
+// Health Check Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest, HealthCheckPass_NoRestart) {
+  manager_->SetRunningForTesting(true);
+  manager_->SetPortsForTesting(MakePorts(sumo_server::kDefaultServerPort));
+  UseFakePortFinder();
+
+  manager_->OnHealthCheckComplete(true);
+  task_environment_.RunUntilIdle();
+
+  EXPECT_EQ(0, port_finder_call_count_);
+}
+
+// =============================================================================
+// Updater Integration Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest, StopCallsUpdaterStop) {
+  manager_->SetRunningForTesting(true);
+  EXPECT_CALL(*updater_, Stop()).Times(1);
+  manager_->Stop();
+}
+
+// =============================================================================
+// Port Preference Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest, LoadsPortsFromPrefs) {
+  prefs_.SetInteger(sumo_server::kCDPServerPort, 8000);
+  prefs_.SetInteger(sumo_server::kProxyPort, 8100);
+
+  auto process_controller = std::make_unique<NiceMock<MockProcessController>>();
+  auto state_store = std::make_unique<NiceMock<MockServerStateStore>>();
+  auto health_checker = std::make_unique<NiceMock<MockHealthChecker>>();
+  auto updater = std::make_unique<NiceMock<MockServerUpdater>>();
+
+  testing::Mock::AllowLeak(process_controller.get());
+  testing::Mock::AllowLeak(state_store.get());
+  testing::Mock::AllowLeak(health_checker.get());
+  testing::Mock::AllowLeak(updater.get());
+
+  ON_CALL(*updater, GetBestServerBinaryPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/path"))));
+  ON_CALL(*updater, GetBestServerResourcesPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/resources"))));
+
+  auto* manager = new SumoServerManager(
+      std::move(process_controller), std::move(state_store),
+      std::move(health_checker), std::move(updater), &prefs_);
+
+  manager->Shutdown();
+}
+
+TEST_F(SumoServerManagerTest, DefaultPortsWhenPrefsEmpty) {
+  EXPECT_EQ(sumo_server::kDefaultCDPPort,
+            prefs_.GetInteger(sumo_server::kCDPServerPort));
+
+  auto process_controller = std::make_unique<NiceMock<MockProcessController>>();
+  auto state_store = std::make_unique<NiceMock<MockServerStateStore>>();
+  auto health_checker = std::make_unique<NiceMock<MockHealthChecker>>();
+  auto updater = std::make_unique<NiceMock<MockServerUpdater>>();
+
+  testing::Mock::AllowLeak(process_controller.get());
+  testing::Mock::AllowLeak(state_store.get());
+  testing::Mock::AllowLeak(health_checker.get());
+  testing::Mock::AllowLeak(updater.get());
+
+  ON_CALL(*updater, GetBestServerBinaryPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/path"))));
+  ON_CALL(*updater, GetBestServerResourcesPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/resources"))));
+
+  auto* manager = new SumoServerManager(
+      std::move(process_controller), std::move(state_store),
+      std::move(health_checker), std::move(updater), &prefs_);
+  manager->Shutdown();
+}
+
+TEST_F(SumoServerManagerTest, MigratesOldMCPPortToProxy) {
+  // Set old pref (simulates pre-upgrade state)
+  prefs_.SetInteger(sumo_server::kMCPServerPort, 9200);
+  // Ensure new proxy pref is at default (0, meaning not yet migrated)
+  prefs_.SetInteger(sumo_server::kProxyPort, 0);
+
+  base::test::ScopedCommandLine scoped_command_line;
+  scoped_command_line.GetProcessCommandLine()->AppendSwitch(
+      sumo::kDisableServer);
+  scoped_command_line.GetProcessCommandLine()->AppendSwitch(
+      ::switches::kRemoteDebuggingPort);
+
+  auto process_controller = std::make_unique<NiceMock<MockProcessController>>();
+  auto state_store = std::make_unique<NiceMock<MockServerStateStore>>();
+  auto health_checker = std::make_unique<NiceMock<MockHealthChecker>>();
+  auto updater = std::make_unique<NiceMock<MockServerUpdater>>();
+
+  testing::Mock::AllowLeak(process_controller.get());
+  testing::Mock::AllowLeak(state_store.get());
+  testing::Mock::AllowLeak(health_checker.get());
+  testing::Mock::AllowLeak(updater.get());
+
+  ON_CALL(*updater, GetBestServerBinaryPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/path"))));
+  ON_CALL(*updater, GetBestServerResourcesPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/resources"))));
+
+  auto* manager = new SumoServerManager(
+      std::move(process_controller), std::move(state_store),
+      std::move(health_checker), std::move(updater), &prefs_);
+
+  manager->Start();
+
+  EXPECT_EQ(9200, manager->GetProxyPort());
+  manager->Shutdown();
+}
+
+TEST_F(SumoServerManagerTest, MakesTheMcpKeyAtFirstRunAndKeepsIt) {
+  EXPECT_EQ("", prefs_.GetString(sumo_server::kMCPKey));
+
+  base::test::ScopedCommandLine scoped_command_line;
+  scoped_command_line.GetProcessCommandLine()->AppendSwitch(
+      sumo::kDisableServer);
+  scoped_command_line.GetProcessCommandLine()->AppendSwitch(
+      ::switches::kRemoteDebuggingPort);
+
+  auto process_controller = std::make_unique<NiceMock<MockProcessController>>();
+  auto state_store = std::make_unique<NiceMock<MockServerStateStore>>();
+  auto health_checker = std::make_unique<NiceMock<MockHealthChecker>>();
+  auto updater = std::make_unique<NiceMock<MockServerUpdater>>();
+
+  testing::Mock::AllowLeak(process_controller.get());
+  testing::Mock::AllowLeak(state_store.get());
+  testing::Mock::AllowLeak(health_checker.get());
+  testing::Mock::AllowLeak(updater.get());
+
+  ON_CALL(*updater, GetBestServerBinaryPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/path"))));
+  ON_CALL(*updater, GetBestServerResourcesPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/resources"))));
+
+  auto* manager = new SumoServerManager(
+      std::move(process_controller), std::move(state_store),
+      std::move(health_checker), std::move(updater), &prefs_);
+
+  manager->Start();
+  const std::string key = prefs_.GetString(sumo_server::kMCPKey);
+  EXPECT_TRUE(sumo_keys::IsValidMcpKey(key));
+  EXPECT_EQ(key, manager->GetMcpKeyForTesting());
+
+  // Settings > MCP > New key clears the pref: a new key replaces it.
+  prefs_.SetString(sumo_server::kMCPKey, "");
+  task_environment_.RunUntilIdle();
+  const std::string new_key = prefs_.GetString(sumo_server::kMCPKey);
+  EXPECT_TRUE(sumo_keys::IsValidMcpKey(new_key));
+  EXPECT_NE(key, new_key);
+  EXPECT_EQ(new_key, manager->GetMcpKeyForTesting());
+
+  // A damaged value is replaced too; a valid one is kept.
+  prefs_.SetString(sumo_server::kMCPKey, "sumo_short");
+  task_environment_.RunUntilIdle();
+  EXPECT_TRUE(
+      sumo_keys::IsValidMcpKey(prefs_.GetString(sumo_server::kMCPKey)));
+  manager->Shutdown();
+}
+
+// =============================================================================
+// Null Prefs Handling Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest, HandlesNullPrefs) {
+  auto process_controller = std::make_unique<NiceMock<MockProcessController>>();
+  auto state_store = std::make_unique<NiceMock<MockServerStateStore>>();
+  auto health_checker = std::make_unique<NiceMock<MockHealthChecker>>();
+  auto updater = std::make_unique<NiceMock<MockServerUpdater>>();
+
+  testing::Mock::AllowLeak(process_controller.get());
+  testing::Mock::AllowLeak(state_store.get());
+  testing::Mock::AllowLeak(health_checker.get());
+  testing::Mock::AllowLeak(updater.get());
+
+  ON_CALL(*updater, GetBestServerBinaryPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/path"))));
+  ON_CALL(*updater, GetBestServerResourcesPath())
+      .WillByDefault(Return(base::FilePath(FILE_PATH_LITERAL("/fake/resources"))));
+
+  auto* manager = new SumoServerManager(
+      std::move(process_controller), std::move(state_store),
+      std::move(health_checker), std::move(updater), nullptr);
+
+  EXPECT_FALSE(manager->IsRunning());
+  EXPECT_EQ(0, manager->GetCDPPort());
+  EXPECT_EQ(0, manager->GetMCPPort());
+  EXPECT_EQ(0, manager->GetProxyPort());
+  manager->Shutdown();
+}
+
+// =============================================================================
+// Null Updater Handling Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest, HandlesNullUpdater) {
+  auto process_controller = std::make_unique<NiceMock<MockProcessController>>();
+  auto state_store = std::make_unique<NiceMock<MockServerStateStore>>();
+  auto health_checker = std::make_unique<NiceMock<MockHealthChecker>>();
+
+  testing::Mock::AllowLeak(process_controller.get());
+  testing::Mock::AllowLeak(state_store.get());
+  testing::Mock::AllowLeak(health_checker.get());
+
+  auto* manager = new SumoServerManager(
+      std::move(process_controller), std::move(state_store),
+      std::move(health_checker), nullptr, &prefs_);
+
+  EXPECT_FALSE(manager->IsRunning());
+  manager->Stop();
+  manager->Shutdown();
+}
+
+// =============================================================================
+// IsRunning State Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest, InitiallyNotRunning) {
+  EXPECT_FALSE(manager_->IsRunning());
+}
+
+TEST_F(SumoServerManagerTest, PortsInitiallyZero) {
+  EXPECT_EQ(0, manager_->GetCDPPort());
+  EXPECT_EQ(0, manager_->GetMCPPort());
+  EXPECT_EQ(0, manager_->GetProxyPort());
+  EXPECT_EQ(0, manager_->GetServerPort());
+}
+
+// =============================================================================
+// Restart Server For Update Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest,
+       RestartForUpdate_FailsWhenAlreadyRestarting) {
+  manager_->SetPortsForTesting(MakePorts(sumo_server::kDefaultServerPort));
+  UseFakePortFinder();
+
+  bool first_callback_called = false;
+  bool second_callback_called = false;
+  bool first_result = true;
+  bool second_result = true;
+
+  manager_->RestartServerForUpdate(base::BindOnce(
+      [](bool* called, bool* result, bool success) {
+        *called = true;
+        *result = success;
+      },
+      &first_callback_called, &first_result));
+
+  manager_->RestartServerForUpdate(base::BindOnce(
+      [](bool* called, bool* result, bool success) {
+        *called = true;
+        *result = success;
+      },
+      &second_callback_called, &second_result));
+
+  EXPECT_TRUE(second_callback_called);
+  EXPECT_FALSE(second_result);
+}
+
+// =============================================================================
+// Process Controller Integration Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest, StopWithoutProcessDoesNotTerminate) {
+  EXPECT_CALL(*process_controller_, Terminate(_, _)).Times(0);
+  EXPECT_CALL(*process_controller_, Kill(_, _)).Times(0);
+  manager_->Stop();
+}
+
+// =============================================================================
+// State Store Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest, StopDeletesStateFile) {
+  manager_->SetRunningForTesting(true);
+
+  EXPECT_CALL(*state_store_, Delete()).Times(1);
+  EXPECT_CALL(*updater_, Stop()).Times(1);
+
+  manager_->Stop();
+}
+
+// =============================================================================
+// Restart Saves Ports to Prefs Tests
+// =============================================================================
+
+TEST_F(SumoServerManagerTest,
+       PortConflictExitAdvancesServerPortWithoutReuse) {
+  SetupSuccessfulLaunch();
+  manager_->SetRunningForTesting(true);
+  manager_->SetPortsForTesting(MakePorts(sumo_server::kDefaultServerPort));
+  UseFakePortFinder(sumo_server::kDefaultServerPort + 1);
+
+  manager_->OnProcessExitedForTesting(2);
+  task_environment_.RunUntilIdle();
+
+  EXPECT_EQ(1, port_finder_call_count_);
+  EXPECT_EQ(sumo_server::kDefaultServerPort + 1,
+            port_finder_starting_port_);
+  EXPECT_FALSE(port_finder_allow_reuse_);
+  EXPECT_EQ(sumo_server::kDefaultServerPort + 1,
+            manager_->GetServerPort());
+  EXPECT_EQ(sumo_server::kDefaultServerPort + 1,
+            prefs_.GetInteger(sumo_server::kServerPort));
+}
+
+TEST_F(SumoServerManagerTest, UpdateRestartKeepsServerPortWithReuse) {
+  SetupSuccessfulLaunch();
+  manager_->SetRunningForTesting(true);
+  manager_->SetPortsForTesting(MakePorts(sumo_server::kDefaultServerPort));
+  UseFakePortFinder(sumo_server::kDefaultServerPort);
+
+  bool callback_called = false;
+  bool callback_result = false;
+  manager_->RestartServerForUpdate(base::BindOnce(
+      [](bool* called, bool* result, bool success) {
+        *called = true;
+        *result = success;
+      },
+      &callback_called, &callback_result));
+
+  task_environment_.RunUntilIdle();
+
+  EXPECT_EQ(1, port_finder_call_count_);
+  EXPECT_EQ(sumo_server::kDefaultServerPort, port_finder_starting_port_);
+  EXPECT_TRUE(port_finder_allow_reuse_);
+  EXPECT_EQ(manager_->GetServerPort(),
+            prefs_.GetInteger(sumo_server::kServerPort));
+  EXPECT_EQ(sumo_server::kDefaultServerPort,
+            prefs_.GetInteger(sumo_server::kServerPort));
+}
+
+}  // namespace
+}  // namespace sumo
