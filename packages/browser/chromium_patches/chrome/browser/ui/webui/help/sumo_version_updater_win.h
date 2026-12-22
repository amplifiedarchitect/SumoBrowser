diff --git a/chrome/browser/ui/webui/help/sumo_version_updater_win.h b/chrome/browser/ui/webui/help/sumo_version_updater_win.h
new file mode 100644
index 0000000000000000000000000000000000000000..6927056e30edb3abee45159d75c6c45f8f152153
--- /dev/null
+++ b/chrome/browser/ui/webui/help/sumo_version_updater_win.h
@@ -0,0 +1,35 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#ifndef CHROME_BROWSER_UI_WEBUI_HELP_SUMO_VERSION_UPDATER_WIN_H_
+#define CHROME_BROWSER_UI_WEBUI_HELP_SUMO_VERSION_UPDATER_WIN_H_
+
+#include "base/scoped_observation.h"
+#include "chrome/browser/sumo_update/browser_updater.h"
+#include "chrome/browser/ui/webui/help/version_updater.h"
+
+// The About page's view of Sumo's updater. The updater does the work and goes
+// on when the page closes.
+class SumoVersionUpdater : public VersionUpdater,
+                           public sumo_update::BrowserUpdater::Observer {
+ public:
+  SumoVersionUpdater();
+  SumoVersionUpdater(const SumoVersionUpdater&) = delete;
+  SumoVersionUpdater& operator=(const SumoVersionUpdater&) = delete;
+  ~SumoVersionUpdater() override;
+
+  // VersionUpdater:
+  void CheckForUpdate(StatusCallback status_callback,
+                      PromoteCallback promote_callback) override;
+
+  // sumo_update::BrowserUpdater::Observer:
+  void OnBrowserUpdaterChanged() override;
+
+ private:
+  StatusCallback status_callback_;
+  base::ScopedObservation<sumo_update::BrowserUpdater,
+                          sumo_update::BrowserUpdater::Observer>
+      observation_{this};
+};
+
+#endif  // CHROME_BROWSER_UI_WEBUI_HELP_SUMO_VERSION_UPDATER_WIN_H_
