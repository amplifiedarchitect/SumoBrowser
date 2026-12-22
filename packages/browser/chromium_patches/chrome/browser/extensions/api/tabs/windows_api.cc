diff --git a/chrome/browser/extensions/api/tabs/windows_api.cc b/chrome/browser/extensions/api/tabs/windows_api.cc
index bbee7c1206cd5b9efdd9261fe6d43943bb031d8c..265de1e3eda4b40a7a116fee39bd04443e113fdf 100644
--- a/chrome/browser/extensions/api/tabs/windows_api.cc
+++ b/chrome/browser/extensions/api/tabs/windows_api.cc
@@ -29,6 +29,7 @@
 #include "chrome/browser/extensions/window_controller.h"
 #include "chrome/browser/extensions/window_controller_list.h"
 #include "chrome/browser/profiles/profile.h"
+#include "chrome/browser/sumo_close_warning/sumo_close_warning.h"
 #include "chrome/browser/tab_list/tab_list_interface.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
@@ -1263,6 +1264,9 @@ ExtensionFunction::ResponseAction WindowsRemoveFunction::Run() {
   if (tab_list && !tab_list->IsThisTabListEditable()) {
     return RespondNow(Error(ExtensionTabUtil::kTabStripNotEditableError));
   }
+  // An extension's close (Sumo's assistant), not the person's: no "Close all N
+  // tabs?" (sumo_close_warning).
+  sumo_close_warning::ScopedSkip skip_close_warning;
   window_controller->window()->Close();  // nocheck
   return RespondNow(NoArguments());
 }
