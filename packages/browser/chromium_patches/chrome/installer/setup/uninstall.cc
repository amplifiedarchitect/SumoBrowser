diff --git a/chrome/installer/setup/uninstall.cc b/chrome/installer/setup/uninstall.cc
index 823e20d1eb27b262701066c650f845c05bb1d690..54fdd5970120895d00a3d36df5db86ee58ca94d3 100644
--- a/chrome/installer/setup/uninstall.cc
+++ b/chrome/installer/setup/uninstall.cc
@@ -50,6 +50,7 @@
 #include "chrome/installer/setup/setup_constants.h"
 #include "chrome/installer/setup/setup_util.h"
 #include "chrome/installer/setup/user_hive_visitor.h"
+#include "chrome/installer/sumo_login/login_entries.h"
 #include "chrome/installer/util/auto_launch_util.h"
 #include "chrome/installer/util/delete_after_reboot_helper.h"
 #include "chrome/installer/util/firewall_manager_win.h"
@@ -939,6 +940,8 @@ InstallStatus UninstallProduct(const ModifyParams& modify_params,
   ClearRlzProductState();
 
   auto_launch_util::DisableStartAtLogin();
+  // Sumo: "Start Sumo when this computer starts", one entry per data folder.
+  sumo_login::RemoveEntriesOf(installer_state.target_path());
 
   base::FilePath chrome_proxy_exe(
       installer_state.target_path().Append(installer::kChromeProxyExe));
