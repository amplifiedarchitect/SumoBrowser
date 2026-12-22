diff --git a/chrome/browser/sumo/server/server_process_launcher.cc b/chrome/browser/sumo/server/server_process_launcher.cc
new file mode 100644
index 0000000000000000000000000000000000000000..c9595399e55ec5ffb8724e3206a55fc2daa4fbd8
--- /dev/null
+++ b/chrome/browser/sumo/server/server_process_launcher.cc
@@ -0,0 +1,21 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/server_process_launcher.h"
+
+#include "base/process/launch.h"
+
+namespace sumo {
+
+base::Process LaunchServerProcess(
+    const base::CommandLine& command_line,
+    const std::map<std::string, std::string>& environment) {
+  base::LaunchOptions options;
+  for (const auto& [name, value] : environment) {
+    options.environment[name] = value;
+  }
+  return base::LaunchProcess(command_line, options);
+}
+
+}  // namespace sumo
