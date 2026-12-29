diff --git a/chrome/browser/sumo/server/sumo_server_update_policy.h b/chrome/browser/sumo/server/sumo_server_update_policy.h
new file mode 100644
index 0000000000000000000000000000000000000000..900bedc6ba1114741d3f86d9f030317507250380
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_update_policy.h
@@ -0,0 +1,45 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UPDATE_POLICY_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UPDATE_POLICY_H_
+
+#include <string_view>
+
+#include "base/version.h"
+#include "chrome/browser/sumo/server/sumo_appcast_parser.h"
+
+namespace base {
+class FilePath;
+}
+
+// What the engine updater may do, apart from the updater itself so each rule is
+// tested in a small binary (sumo_ports_unittests).
+namespace sumo_server {
+
+// The engine updates itself only where the browser does: in the official build,
+// and never in a Microsoft Store install, which only the Store updates.
+bool ServerUpdatesAllowed();
+bool ServerUpdatesAllowed(bool updates_enabled, bool store_install);
+
+// False when the feed item needs a newer Sumo than `browser` (its
+// sumo:minimumBrowserVersion), or names a lowest version that can't be read.
+bool SupportsBrowser(const AppcastItem& item, const base::Version& browser);
+
+// False when `code` needs a newer runtime than `installed`, the one in the
+// installed program, or either is unknown. Only a browser update brings a
+// runtime, so such an update waits for it.
+bool SupportsRuntime(const AppcastEnclosure& code,
+                     const base::Version& installed);
+
+// True only if `signature` (base64) is the Ed25519 signature of the file's
+// bytes by the private half of `public_key` (base64). Reads the whole file:
+// call it where blocking is allowed. An empty key, as in a build from the
+// source, verifies nothing.
+bool VerifyArchiveSignature(const base::FilePath& archive,
+                            std::string_view signature,
+                            std::string_view public_key);
+
+}  // namespace sumo_server
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UPDATE_POLICY_H_
