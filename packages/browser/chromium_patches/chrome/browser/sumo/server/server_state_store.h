diff --git a/chrome/browser/sumo/server/server_state_store.h b/chrome/browser/sumo/server/server_state_store.h
new file mode 100644
index 0000000000000000000000000000000000000000..cbbfb6016a53b26a3acbe089b6f18decf4daed65
--- /dev/null
+++ b/chrome/browser/sumo/server/server_state_store.h
@@ -0,0 +1,36 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SERVER_STATE_STORE_H_
+#define CHROME_BROWSER_SUMO_SERVER_SERVER_STATE_STORE_H_
+
+#include <optional>
+
+#include "chrome/browser/sumo/server/sumo_server_utils.h"
+
+namespace sumo {
+
+// Interface for state file persistence used in orphan recovery.
+// The state file records the PID and creation time of the running server
+// so that if Chromium crashes, a new instance can detect and kill orphans.
+class ServerStateStore {
+ public:
+  virtual ~ServerStateStore() = default;
+
+  // Read state file.
+  // Returns nullopt if file doesn't exist or has invalid format.
+  virtual std::optional<server_utils::ServerState> Read() = 0;
+
+  // Write state file with pid and creation_time.
+  // Returns true on success.
+  virtual bool Write(const server_utils::ServerState& state) = 0;
+
+  // Delete state file.
+  // Returns true on success (or if file didn't exist).
+  virtual bool Delete() = 0;
+};
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SERVER_STATE_STORE_H_
