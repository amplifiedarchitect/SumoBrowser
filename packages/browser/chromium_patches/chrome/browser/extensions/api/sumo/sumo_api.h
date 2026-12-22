diff --git a/chrome/browser/extensions/api/sumo/sumo_api.h b/chrome/browser/extensions/api/sumo/sumo_api.h
new file mode 100644
index 0000000000000000000000000000000000000000..298b64208b2496711d920524d3915a26d25ed957
--- /dev/null
+++ b/chrome/browser/extensions/api/sumo/sumo_api.h
@@ -0,0 +1,254 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_EXTENSIONS_API_SUMO_SUMO_API_H_
+#define CHROME_BROWSER_EXTENSIONS_API_SUMO_SUMO_API_H_
+
+#include "extensions/browser/extension_function.h"
+#include "ui/shell_dialogs/select_file_dialog.h"
+
+namespace extensions::api {
+
+// The base of every chrome.sumo function: only Sumo's own agent extension may
+// call one. Any extension can ask for the "sumo" permission in its manifest.
+class SumoApiFunction : public ExtensionFunction {
+ protected:
+  ~SumoApiFunction() override = default;
+
+  bool PreRunValidation(std::string* error) override;
+};
+
+class SumoGetPrefFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.getPref", SUMO_GETPREF)
+
+  SumoGetPrefFunction() = default;
+
+ protected:
+  ~SumoGetPrefFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoSetPrefFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.setPref", SUMO_SETPREF)
+
+  SumoSetPrefFunction() = default;
+
+ protected:
+  ~SumoSetPrefFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoGetVersionNumberFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.getVersionNumber",
+                             SUMO_GETVERSIONNUMBER)
+
+  SumoGetVersionNumberFunction() = default;
+
+ protected:
+  ~SumoGetVersionNumberFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoGetSumoVersionNumberFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.getSumoVersionNumber",
+                             SUMO_GETSUMOVERSIONNUMBER)
+
+  SumoGetSumoVersionNumberFunction() = default;
+
+ protected:
+  ~SumoGetSumoVersionNumberFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoChoosePathFunction : public SumoApiFunction,
+                                    public ui::SelectFileDialog::Listener {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.choosePath", SUMO_CHOOSEPATH)
+
+  SumoChoosePathFunction();
+  SumoChoosePathFunction(const SumoChoosePathFunction&) = delete;
+  SumoChoosePathFunction& operator=(const SumoChoosePathFunction&) =
+      delete;
+
+  // ui::SelectFileDialog::Listener:
+  void FileSelected(const ui::SelectedFileInfo& file, int index) override;
+  void FileSelectionCanceled() override;
+
+ protected:
+  ~SumoChoosePathFunction() override;
+
+  ResponseAction Run() override;
+
+ private:
+  scoped_refptr<ui::SelectFileDialog> select_file_dialog_;
+};
+
+class SumoShowToastFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.showToast", SUMO_SHOWTOAST)
+
+  SumoShowToastFunction() = default;
+
+ protected:
+  ~SumoShowToastFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoShowInfoBarFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.showInfoBar", SUMO_SHOWINFOBAR)
+
+  SumoShowInfoBarFunction() = default;
+
+ protected:
+  ~SumoShowInfoBarFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoRequestAttentionFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.requestAttention",
+                             SUMO_REQUESTATTENTION)
+
+  SumoRequestAttentionFunction() = default;
+
+ protected:
+  ~SumoRequestAttentionFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoCancelAttentionFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.cancelAttention",
+                             SUMO_CANCELATTENTION)
+
+  SumoCancelAttentionFunction() = default;
+
+ protected:
+  ~SumoCancelAttentionFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoSetDockBadgeFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.setDockBadge", SUMO_SETDOCKBADGE)
+
+  SumoSetDockBadgeFunction() = default;
+
+ protected:
+  ~SumoSetDockBadgeFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+// Sumo: reveals a local file/folder in the OS file manager (chat file links).
+class SumoShowItemInFolderFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.showItemInFolder",
+                             SUMO_SHOWITEMINFOLDER)
+
+  SumoShowItemInFolderFunction() = default;
+
+ protected:
+  ~SumoShowItemInFolderFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+// Sumo Sync (sumo_sync_api.cc): only Sumo's agent extension may call these.
+
+class SumoGetSyncStatusFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.getSyncStatus", SUMO_GETSYNCSTATUS)
+
+  SumoGetSyncStatusFunction() = default;
+
+ protected:
+  ~SumoGetSyncStatusFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoCreateSyncCodeFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.createSyncCode", SUMO_CREATESYNCCODE)
+
+  SumoCreateSyncCodeFunction() = default;
+
+ protected:
+  ~SumoCreateSyncCodeFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoGetSyncChainIdFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.getSyncChainId", SUMO_GETSYNCCHAINID)
+
+  SumoGetSyncChainIdFunction() = default;
+
+ protected:
+  ~SumoGetSyncChainIdFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+class SumoJoinSyncChainFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.joinSyncChain", SUMO_JOINSYNCCHAIN)
+
+  SumoJoinSyncChainFunction() = default;
+
+ protected:
+  ~SumoJoinSyncChainFunction() override = default;
+
+  ResponseAction Run() override;
+
+ private:
+  void OnJoinResult(bool joined);
+  void OnTimeout();
+};
+
+class SumoLeaveSyncChainFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.leaveSyncChain", SUMO_LEAVESYNCCHAIN)
+
+  SumoLeaveSyncChainFunction() = default;
+
+ protected:
+  ~SumoLeaveSyncChainFunction() override = default;
+
+  ResponseAction Run() override;
+
+ private:
+  void OnLeft();
+};
+
+class SumoRemoveSyncDeviceFunction : public SumoApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sumo.removeSyncDevice", SUMO_REMOVESYNCDEVICE)
+
+  SumoRemoveSyncDeviceFunction() = default;
+
+ protected:
+  ~SumoRemoveSyncDeviceFunction() override = default;
+
+  ResponseAction Run() override;
+};
+
+}  // namespace extensions::api
+
+#endif  // CHROME_BROWSER_EXTENSIONS_API_SUMO_SUMO_API_H_
