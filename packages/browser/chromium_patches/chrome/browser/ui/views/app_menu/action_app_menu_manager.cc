diff --git a/chrome/browser/ui/views/app_menu/action_app_menu_manager.cc b/chrome/browser/ui/views/app_menu/action_app_menu_manager.cc
index 9b5850dcad8ef712cd2143d43a3c5645b0b63db5..4cd9899f8d7000dc2e682cd89c24f33a6e3bbd24 100644
--- a/chrome/browser/ui/views/app_menu/action_app_menu_manager.cc
+++ b/chrome/browser/ui/views/app_menu/action_app_menu_manager.cc
@@ -149,8 +149,8 @@ bool IsRequestingTabletSite(BrowserWindowInterface* browser) {
 #endif
 
 bool ArePromotionsEnabled() {
-  PrefService* local_state = g_browser_process->local_state();
-  return local_state && local_state->GetBoolean(prefs::kPromotionsEnabled);
+  // Sumo: Google's promotions are removed.
+  return false;
 }
 
 #if !BUILDFLAG(IS_CHROMEOS)
