diff --git a/chrome/installer/setup/sumo_install_ui.h b/chrome/installer/setup/sumo_install_ui.h
new file mode 100644
index 0000000000000000000000000000000000000000..f1a5263089d16ae7b1a83f77b344f7215c724689
--- /dev/null
+++ b/chrome/installer/setup/sumo_install_ui.h
@@ -0,0 +1,39 @@
+// Copyright 2026 BrowserOS Authors. All rights reserved.
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_INSTALLER_SETUP_SUMO_INSTALL_UI_H_
+#define CHROME_INSTALLER_SETUP_SUMO_INSTALL_UI_H_
+
+#include <memory>
+
+#include "base/threading/platform_thread.h"
+
+namespace installer {
+
+// Minimal progress UI for interactive Sumo first installs. The UI runs on
+// its own thread so setup's install work can continue on the caller's thread.
+class SumoInstallUI {
+ public:
+  explicit SumoInstallUI(bool should_show);
+  SumoInstallUI(const SumoInstallUI&) = delete;
+  SumoInstallUI& operator=(const SumoInstallUI&) = delete;
+  ~SumoInstallUI();
+
+  void Show();
+  void Close();
+  void CloseAndShowFailureMessage(int install_msg_base);
+
+ private:
+  class UIThreadDelegate;
+
+  const bool should_show_;
+  std::unique_ptr<UIThreadDelegate> ui_thread_;
+  base::PlatformThreadHandle thread_handle_;
+};
+
+void ShowSumoInstallFailureMessageBox(int install_msg_base);
+
+}  // namespace installer
+
+#endif  // CHROME_INSTALLER_SETUP_SUMO_INSTALL_UI_H_
