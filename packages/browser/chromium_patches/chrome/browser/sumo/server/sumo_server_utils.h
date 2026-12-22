diff --git a/chrome/browser/sumo/server/sumo_server_utils.h b/chrome/browser/sumo/server/sumo_server_utils.h
new file mode 100644
index 0000000000000000000000000000000000000000..9b699e1532fdfe8fef83737380eeb0a116e17162
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_utils.h
@@ -0,0 +1,80 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UTILS_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UTILS_H_
+
+#include <optional>
+#include <string>
+
+#include "base/files/file_path.h"
+#include "base/process/process_handle.h"
+#include "base/time/time.h"
+#include "build/build_config.h"
+
+namespace sumo::server_utils {
+
+// =============================================================================
+// Path Utilities
+// =============================================================================
+
+// Returns the execution directory under user data (~/.sumo or equivalent).
+// Creates the directory if it doesn't exist.
+base::FilePath GetExecutionDir();
+
+// Returns path to the bundled server executable.
+base::FilePath GetBundledExecutablePath();
+
+// Returns path to the bundled server resources directory.
+base::FilePath GetBundledResourcesPath();
+
+// Returns path to the lock file (execution_dir/server.lock).
+base::FilePath GetLockFilePath();
+
+// Returns path to the state file (execution_dir/server.state).
+base::FilePath GetStateFilePath();
+
+// =============================================================================
+// State File (Orphan Recovery)
+// =============================================================================
+
+struct ServerState {
+  base::ProcessId pid = 0;
+  int64_t creation_time = 0;  // Process creation time in milliseconds
+};
+
+// Reads the state file. Returns nullopt if file doesn't exist or is invalid.
+std::optional<ServerState> ReadStateFile();
+
+// Writes the state file with pid and creation_time.
+bool WriteStateFile(const ServerState& state);
+
+// Deletes the state file.
+bool DeleteStateFile();
+
+// =============================================================================
+// Process Utilities
+// =============================================================================
+
+// Returns the process creation time in milliseconds since epoch.
+// Platform-specific implementation (macOS/Linux/Windows).
+std::optional<int64_t> GetProcessCreationTime(base::ProcessId pid);
+
+// Returns true if a process with the given PID exists.
+bool ProcessExists(base::ProcessId pid);
+
+// Kills a process. First sends SIGTERM, waits for graceful_timeout,
+// then sends SIGKILL if still running.
+bool KillProcess(base::ProcessId pid, base::TimeDelta graceful_timeout);
+
+#if BUILDFLAG(IS_WIN)
+// Asks the server on 127.0.0.1:`port` to stop by itself (POST /shutdown), so
+// it can finish its own cleanup; Windows has no SIGTERM. Blocks up to ~2 s.
+// Returns true if the request was sent.
+bool RequestShutdown(int port);
+#endif
+
+}  // namespace sumo::server_utils
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UTILS_H_
