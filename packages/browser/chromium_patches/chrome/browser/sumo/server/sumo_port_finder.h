diff --git a/chrome/browser/sumo/server/sumo_port_finder.h b/chrome/browser/sumo/server/sumo_port_finder.h
new file mode 100644
index 0000000000000000000000000000000000000000..7b0233f0285a3c9a6241f55d0b10091f8af19452
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_port_finder.h
@@ -0,0 +1,35 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_PORT_FINDER_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_PORT_FINDER_H_
+
+#include <set>
+
+#include "build/build_config.h"
+
+namespace sumo::server_utils {
+
+// Finds an available port starting from starting_port.
+// Skips ports in the excluded set to prevent collisions between services.
+// When |allow_reuse| is true, the check uses SO_REUSEADDR so that ports in
+// TIME_WAIT (e.g. after a crash) are treated as available.
+int FindAvailablePort(int starting_port,
+                      const std::set<int>& excluded,
+                      bool allow_reuse = false);
+
+// Returns true if the specified port is available for binding on 127.0.0.1.
+// Never listens beyond this computer.
+// When |allow_reuse| is true, uses SO_REUSEADDR for the probe.
+bool IsPortAvailable(int port, bool allow_reuse = false);
+
+#if BUILDFLAG(IS_WIN)
+// Returns true if a program listens on |port| on every address of this
+// computer. Reads the system's list of listeners; opens no socket.
+bool IsListeningOnAllAddresses(int port);
+#endif
+
+}  // namespace sumo::server_utils
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_PORT_FINDER_H_
