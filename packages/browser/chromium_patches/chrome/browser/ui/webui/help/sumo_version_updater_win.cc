diff --git a/chrome/browser/ui/webui/help/sumo_version_updater_win.cc b/chrome/browser/ui/webui/help/sumo_version_updater_win.cc
new file mode 100644
index 0000000000000000000000000000000000000000..ae71b492f1e2f3d968c1c1ef4e353190587da5f0
--- /dev/null
+++ b/chrome/browser/ui/webui/help/sumo_version_updater_win.cc
@@ -0,0 +1,84 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/ui/webui/help/sumo_version_updater_win.h"
+
+#include <string>
+
+using sumo_update::BrowserUpdater;
+
+namespace {
+
+std::u16string ErrorText(BrowserUpdater::Error error) {
+  switch (error) {
+    case BrowserUpdater::Error::kNone:
+      return std::u16string();
+    case BrowserUpdater::Error::kCheck:
+      return u"Sumo couldn't check for updates. Check your internet "
+             u"connection.";
+    case BrowserUpdater::Error::kDownload:
+      return u"The update download was interrupted. Try again.";
+    case BrowserUpdater::Error::kSignature:
+      return u"The update could not be verified and was deleted.";
+    case BrowserUpdater::Error::kInstall:
+      return u"The update could not be installed.";
+  }
+}
+
+}  // namespace
+
+SumoVersionUpdater::SumoVersionUpdater() {
+  observation_.Observe(&BrowserUpdater::GetInstance());
+}
+
+SumoVersionUpdater::~SumoVersionUpdater() = default;
+
+void SumoVersionUpdater::CheckForUpdate(StatusCallback status_callback,
+                                        PromoteCallback) {
+  status_callback_ = std::move(status_callback);
+  BrowserUpdater::GetInstance().Check();
+  // Check() leaves an update that is on its way alone: show where it is.
+  OnBrowserUpdaterChanged();
+}
+
+void SumoVersionUpdater::OnBrowserUpdaterChanged() {
+  if (!status_callback_) {
+    return;
+  }
+  const BrowserUpdater& updater = BrowserUpdater::GetInstance();
+  Status status = CHECKING;
+  int progress = 0;
+  std::string version;
+  int64_t size = 0;
+  std::u16string message;
+  switch (updater.state()) {
+    case BrowserUpdater::State::kIdle:
+    case BrowserUpdater::State::kChecking:
+      break;
+    case BrowserUpdater::State::kUpToDate:
+      status = UPDATED;
+      break;
+    case BrowserUpdater::State::kAvailable:
+      status = NEED_PERMISSION_TO_UPDATE;
+      version = updater.update()->version;
+      size = updater.update()->size;
+      break;
+    case BrowserUpdater::State::kDownloading:
+      status = UPDATING;
+      progress = updater.progress();
+      break;
+    case BrowserUpdater::State::kInstalling:
+      status = UPDATING;
+      progress = 100;
+      message = u"Installing the update";
+      break;
+    case BrowserUpdater::State::kReady:
+      status = NEARLY_UPDATED;
+      break;
+    case BrowserUpdater::State::kFailed:
+      status = FAILED;
+      message = ErrorText(updater.error());
+      break;
+  }
+  status_callback_.Run(status, progress, false, false, version, size, message);
+}
