diff --git a/chrome/browser/sumo/server/server_process_launcher_unittest.cc b/chrome/browser/sumo/server/server_process_launcher_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..edd2e5ad86a5719c36cacce84932d5e412f6c2e0
--- /dev/null
+++ b/chrome/browser/sumo/server/server_process_launcher_unittest.cc
@@ -0,0 +1,79 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/server_process_launcher.h"
+
+#include "build/build_config.h"
+
+#if BUILDFLAG(IS_WIN)
+#include <windows.h>
+#endif
+
+#include "base/environment.h"
+#include "base/test/multiprocess_test.h"
+#include "base/test/test_timeouts.h"
+#include "testing/gtest/include/gtest/gtest.h"
+#include "testing/multiprocess_func_list.h"
+
+namespace sumo {
+namespace {
+
+MULTIPROCESS_TEST_MAIN(ManagedServerChild) {
+  return 0;
+}
+
+// The server's keys reach it in its environment.
+MULTIPROCESS_TEST_MAIN(ManagedServerKeyChild) {
+  std::unique_ptr<base::Environment> env = base::Environment::Create();
+  return env->GetVar("SUMO_TEST_LAUNCH_KEY") == std::string(64, 'a') ? 0 : 1;
+}
+
+#if BUILDFLAG(IS_WIN)
+MULTIPROCESS_TEST_MAIN(ManagedServerNoConsoleChild) {
+  return ::GetConsoleWindow() == nullptr ? 0 : 1;
+}
+#endif
+
+class ServerProcessLauncherTest : public base::MultiProcessTest {};
+
+TEST_F(ServerProcessLauncherTest, ReturnsManagedProcess) {
+  base::Process process =
+      LaunchServerProcess(MakeCmdLine("ManagedServerChild"));
+  ASSERT_TRUE(process.IsValid());
+
+  int exit_code = -1;
+  ASSERT_TRUE(process.WaitForExitWithTimeout(TestTimeouts::action_max_timeout(),
+                                             &exit_code));
+  EXPECT_EQ(0, exit_code);
+}
+
+TEST_F(ServerProcessLauncherTest, GivesTheServerItsEnvironment) {
+  base::Process process =
+      LaunchServerProcess(MakeCmdLine("ManagedServerKeyChild"),
+                          {{"SUMO_TEST_LAUNCH_KEY", std::string(64, 'a')}});
+  ASSERT_TRUE(process.IsValid());
+
+  int exit_code = -1;
+  ASSERT_TRUE(process.WaitForExitWithTimeout(TestTimeouts::action_max_timeout(),
+                                             &exit_code));
+  EXPECT_EQ(0, exit_code);
+  // The browser's own environment does not get the key.
+  EXPECT_FALSE(base::Environment::Create()->HasVar("SUMO_TEST_LAUNCH_KEY"));
+}
+
+#if BUILDFLAG(IS_WIN)
+TEST_F(ServerProcessLauncherTest, LaunchesWithoutConsoleWindow) {
+  base::Process process =
+      LaunchServerProcess(MakeCmdLine("ManagedServerNoConsoleChild"));
+  ASSERT_TRUE(process.IsValid());
+
+  int exit_code = -1;
+  ASSERT_TRUE(process.WaitForExitWithTimeout(TestTimeouts::action_max_timeout(),
+                                             &exit_code));
+  EXPECT_EQ(0, exit_code);
+}
+#endif
+
+}  // namespace
+}  // namespace sumo
