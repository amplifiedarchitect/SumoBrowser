diff --git a/chrome/browser/sumo/server/sumo_server_constants.h b/chrome/browser/sumo/server/sumo_server_constants.h
new file mode 100644
index 0000000000000000000000000000000000000000..2ff8df81d484aa1b9899be32f55716dd2f091ece
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_constants.h
@@ -0,0 +1,45 @@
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
+inline constexpr size_t kMaxUpdatePackageSize = 32 * 1024 * 1024;  // 32 MB
+
+// Directory and file names (server_downloads.h)
+inline constexpr char kCodeDirectoryName[] = "code";
+inline constexpr char kReadyCodeFileName[] = "code_version";
+inline constexpr char kPackedCodeFileName[] = "server.code.gz";
+inline constexpr char kRuntimeVersionFileName[] = "bun_version.txt";
+inline constexpr char kProgramsDirectoryName[] = "versions";
+inline constexpr char kReadyProgramFileName[] = "current_version";
+inline constexpr char kPendingUpdateDirectoryName[] = "pending_update";
+inline constexpr char kDownloadFileName[] = "download.zip";
+
+}  // namespace sumo_server
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_CONSTANTS_H_
