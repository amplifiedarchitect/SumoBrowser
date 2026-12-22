diff --git a/chrome/browser/sumo/server/sumo_server_utils_unittest.cc b/chrome/browser/sumo/server/sumo_server_utils_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..e7cca55704018ca5c782a667607049058754cdad
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_utils_unittest.cc
@@ -0,0 +1,48 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_utils.h"
+
+#include "base/files/file_path.h"
+#include "base/files/file_util.h"
+#include "base/files/scoped_temp_dir.h"
+#include "testing/gtest/include/gtest/gtest.h"
+
+namespace sumo::server_utils {
+namespace {
+
+// =============================================================================
+// ServerState Struct Tests
+// =============================================================================
+
+TEST(ServerUtilsStateTest, DefaultStateValues) {
+  ServerState state;
+  EXPECT_EQ(0, state.pid);
+  EXPECT_EQ(0, state.creation_time);
+}
+
+// =============================================================================
+// Path Utility Tests
+// =============================================================================
+
+TEST(ServerUtilsPathTest, GetLockFilePath_EndsWithServerLock) {
+  base::FilePath lock_path = GetLockFilePath();
+
+  // Should end with "server.lock" (may be empty if execution dir fails)
+  if (!lock_path.empty()) {
+    EXPECT_EQ("server.lock", lock_path.BaseName().AsUTF8Unsafe());
+  }
+}
+
+TEST(ServerUtilsPathTest, GetStateFilePath_EndsWithServerState) {
+  base::FilePath state_path = GetStateFilePath();
+
+  // Should end with "server.state" (may be empty if execution dir fails)
+  if (!state_path.empty()) {
+    EXPECT_EQ("server.state", state_path.BaseName().AsUTF8Unsafe());
+  }
+}
+
+}  // namespace
+}  // namespace sumo::server_utils
