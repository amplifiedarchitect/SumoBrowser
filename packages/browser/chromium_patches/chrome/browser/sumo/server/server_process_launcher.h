diff --git a/chrome/browser/sumo/server/server_process_launcher.h b/chrome/browser/sumo/server/server_process_launcher.h
new file mode 100644
index 0000000000000000000000000000000000000000..5707696d9d51bd875de07fcfb8a288987c3f273c
--- /dev/null
+++ b/chrome/browser/sumo/server/server_process_launcher.h
@@ -0,0 +1,28 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SERVER_PROCESS_LAUNCHER_H_
+#define CHROME_BROWSER_SUMO_SERVER_SERVER_PROCESS_LAUNCHER_H_
+
+#include <map>
+#include <string>
+
+#include "base/process/process.h"
+
+namespace base {
+class CommandLine;
+}
+
+namespace sumo {
+
+// Launches a managed server with platform-appropriate background semantics.
+// Starts the managed server with no window. `environment` is added to the
+// browser's own environment for it alone (the server's keys).
+base::Process LaunchServerProcess(
+    const base::CommandLine& command_line,
+    const std::map<std::string, std::string>& environment = {});
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SERVER_PROCESS_LAUNCHER_H_
