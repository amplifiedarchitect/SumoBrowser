diff --git a/chrome/browser/ui/toolbar/app_menu_model.cc b/chrome/browser/ui/toolbar/app_menu_model.cc
index 5948689e73c2d41c2a2ed141cfdba1d6a76198e0..5a08a69769e00e38cd775f63b3d70c8de6a12494 100644
--- a/chrome/browser/ui/toolbar/app_menu_model.cc
+++ b/chrome/browser/ui/toolbar/app_menu_model.cc
@@ -4,6 +4,8 @@
 
 #include "chrome/browser/ui/toolbar/app_menu_model.h"
 
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
+
 #include <algorithm>
 #include <cmath>
 #include <memory>
@@ -942,8 +944,8 @@ SaveAndShareSubMenuModel::SaveAndShareSubMenuModel(
 }
 
 bool ArePromotionsEnabled() {
-  PrefService* local_state = g_browser_process->local_state();
-  return local_state && local_state->GetBoolean(prefs::kPromotionsEnabled);
+  // Sumo: Google's promotions are removed.
+  return false;
 }
 
 }  // namespace
@@ -2218,6 +2220,18 @@ void AppMenuModel::Build() {
     SetElementIdentifierAt(
         GetIndexOfCommandId(IDC_NEW_INCOGNITO_WINDOW).value(),
         kIncognitoMenuItem);
+    // Sumo: New Tor window.
+    AddItemWithIcon(IDC_SUMO_NEW_TOR_WINDOW, u"New Incognito window with Tor",
+                    ui::ImageModel::FromVectorIcon(
+                        kSumoTorIcon, ui::kColorMenuIcon,
+                        ui::SimpleMenuModel::kDefaultIconSize));
+    if (sumo_tor::IsTorProfile(browser_->GetProfile())) {
+      AddItemWithIcon(IDC_SUMO_NEW_TOR_CONNECTION_FOR_SITE,
+                      u"New Tor connection for this site",
+                      ui::ImageModel::FromVectorIcon(
+                          kSumoTorIcon, ui::kColorMenuIcon,
+                          ui::SimpleMenuModel::kDefaultIconSize));
+    }
 
     bool isolated_mode_enabled =
         enterprise_isolated_mode::IsolatedModeReplacesIncognito(
