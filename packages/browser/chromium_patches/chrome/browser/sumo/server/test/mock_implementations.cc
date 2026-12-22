diff --git a/chrome/browser/sumo/server/test/mock_implementations.cc b/chrome/browser/sumo/server/test/mock_implementations.cc
new file mode 100644
index 0000000000000000000000000000000000000000..a5b9a548c5f0f2bbeea83985411fa787869c1579
--- /dev/null
+++ b/chrome/browser/sumo/server/test/mock_implementations.cc
@@ -0,0 +1,24 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/test/mock_health_checker.h"
+#include "chrome/browser/sumo/server/test/mock_process_controller.h"
+#include "chrome/browser/sumo/server/test/mock_server_state_store.h"
+#include "chrome/browser/sumo/server/test/mock_server_updater.h"
+
+namespace sumo {
+
+MockHealthChecker::MockHealthChecker() = default;
+MockHealthChecker::~MockHealthChecker() = default;
+
+MockProcessController::MockProcessController() = default;
+MockProcessController::~MockProcessController() = default;
+
+MockServerStateStore::MockServerStateStore() = default;
+MockServerStateStore::~MockServerStateStore() = default;
+
+MockServerUpdater::MockServerUpdater() = default;
+MockServerUpdater::~MockServerUpdater() = default;
+
+}  // namespace sumo
