diff --git a/chrome/browser/sumo/server/sumo_server_constants.h b/chrome/browser/sumo/server/sumo_server_constants.h
new file mode 100644
index 0000000000000000000000000000000000000000..55a2972265f50d8cbd8d8d3e3e7d91b3c046e1ca
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_constants.h
@@ -0,0 +1,44 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_CONSTANTS_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_CONSTANTS_H_
+
+#include "base/time/time.h"
+
+namespace sumo_server {
+
+// The feed address lives on ManagedServerDescriptor; what verifies an update is
+// Sumo's one update key, sumo_update::PublicKey().
+
+// Interval between update checks
+inline constexpr base::TimeDelta kUpdateCheckInterval = base::Minutes(15);
+
+// Maximum number of old versions to keep in the versions directory
+inline constexpr int kMaxVersionsToKeep = 2;
+
+// Timeout for downloading update packages
+inline constexpr base::TimeDelta kDownloadTimeout = base::Minutes(10);
+
+// Timeout for fetching appcast XML
+inline constexpr base::TimeDelta kAppcastFetchTimeout = base::Seconds(30);
+
+// Timeout for fetching server status
+inline constexpr base::TimeDelta kStatusCheckTimeout = base::Seconds(5);
+
+// Maximum size of appcast XML (prevent DoS via huge responses)
+inline constexpr size_t kMaxAppcastSize = 512 * 1024;  // 512 KB
+
+// Maximum size of update package (prevent disk exhaustion)
+inline constexpr size_t kMaxUpdatePackageSize = 200 * 1024 * 1024;  // 200 MB
+
+// Directory and file names
+inline constexpr char kVersionsDirectoryName[] = "versions";
+inline constexpr char kCurrentVersionFileName[] = "current_version";
+inline constexpr char kPendingUpdateDirectoryName[] = "pending_update";
+inline constexpr char kDownloadFileName[] = "download.zip";
+
+}  // namespace sumo_server
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_CONSTANTS_H_
