diff --git a/chrome/browser/sumo/core/sumo_switches.h b/chrome/browser/sumo/core/sumo_switches.h
new file mode 100644
index 0000000000000000000000000000000000000000..b8c0db85f1e22b590319341723a954f7323bf964
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_switches.h
@@ -0,0 +1,36 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_CORE_SUMO_SWITCHES_H_
+#define CHROME_BROWSER_SUMO_CORE_SUMO_SWITCHES_H_
+
+namespace sumo {
+
+inline constexpr char kDisableServer[] = "disable-sumo-server";
+inline constexpr char kDisableServerUpdater[] =
+    "disable-sumo-server-updater";
+inline constexpr char kServerAppcastUrl[] = "sumo-server-appcast-url";
+inline constexpr char kServerResourcesDir[] = "sumo-server-resources-dir";
+inline constexpr char kCDPPort[] = "sumo-cdp-port";
+inline constexpr char kProxyPort[] = "sumo-proxy-port";
+inline constexpr char kServerPort[] = "sumo-server-port";
+inline constexpr char kDisableExtensions[] = "disable-sumo-extensions";
+inline constexpr char kExtensionsUrl[] = "sumo-extensions-url";
+inline constexpr char kDisableUrlOverrides[] =
+    "sumo-disable-url-overrides";
+// A test update feed in place of Sumo's appcast (Sparkle on macOS, Sumo's updater on
+// Windows; the update test). What it names must still carry Sumo's signature.
+inline constexpr char kSparkleUrl[] = "sumo-sparkle-url";
+// A test folder in place of Sumo's filter lists (the update test); its manifest
+// must still carry Sumo's signature.
+inline constexpr char kFiltersUrl[] = "sumo-filters-url";
+inline constexpr char kSparkleForceCheck[] = "sumo-sparkle-force-check";
+inline constexpr char kSparkleDryRun[] = "sparkle-dry-run";
+inline constexpr char kSparkleSkipSignature[] = "sparkle-skip-signature";
+inline constexpr char kSparkleSpoofVersion[] = "sparkle-spoof-version";
+inline constexpr char kSparkleVerbose[] = "sparkle-verbose";
+inline constexpr char kDockIcon[] = "sumo-dock-icon";
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CORE_SUMO_SWITCHES_H_
