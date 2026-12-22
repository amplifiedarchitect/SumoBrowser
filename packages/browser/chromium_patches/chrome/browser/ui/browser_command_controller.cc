diff --git a/chrome/browser/ui/browser_command_controller.cc b/chrome/browser/ui/browser_command_controller.cc
index d9c2776a57968cffbb0c73a3412f603fe8dab504..075109c8d93fa21e4469b7ddf8b7632ff17f30fd 100644
--- a/chrome/browser/ui/browser_command_controller.cc
+++ b/chrome/browser/ui/browser_command_controller.cc
@@ -5,8 +5,10 @@
 #include "chrome/browser/ui/browser_command_controller.h"
 
 #include <algorithm>
+#include <optional>
 #include <string>
 #include <string_view>
+#include <tuple>
 
 #include "base/check_deref.h"
 #include "base/debug/profiler.h"
@@ -20,6 +22,8 @@
 #include "chrome/browser/actor/ui/actor_overlay_web_view.h"
 #include "chrome/browser/bookmarks/bookmark_model_factory.h"
 #include "chrome/browser/browser_process.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
 #include "chrome/browser/defaults.h"
 #include "chrome/browser/enterprise/isolated_mode/isolated_mode_settings_service_factory.h"
 #include "chrome/browser/glic/public/glic_enabling.h"
@@ -47,6 +51,7 @@
 #include "chrome/browser/ui/fullscreen/browser_window_fullscreen_controller.h"
 #include "chrome/browser/ui/profiles/profile_view_utils.h"
 #include "chrome/browser/ui/side_panel/side_panel_entry_id.h"
+#include "chrome/browser/ui/side_panel/side_panel_entry_key.h"
 #include "chrome/browser/ui/side_panel/side_panel_ui.h"
 #include "chrome/browser/ui/tabs/tab_strip_model.h"
 #include "chrome/browser/ui/toolbar/chrome_labs/chrome_labs_utils.h"
@@ -57,6 +62,7 @@
 #include "chrome/browser/ui/web_applications/web_app_tabbed_utils.h"
 #include "chrome/browser/ui/webui/side_panel/customize_chrome/customize_chrome_section.h"
 #include "chrome/browser/ui/window_feature_controller/window_feature_controller.h"
+#include "chrome/browser/ui/ui_features.h"
 #include "chrome/common/chrome_features.h"
 #include "chrome/common/content_restriction.h"
 #include "chrome/common/pref_names.h"
@@ -470,7 +476,6 @@ void BrowserCommandController::GlicActiveInstanceChanged(
 void BrowserCommandController::TtcStateChanged(ttc::ServiceState state) {
   UpdateTtcState(state);
 }
-
 void BrowserCommandController::FindBarVisibilityChanged() {
   // Block find command updates in locked fullscreen mode unless the instance is
   // locked for OnTask (only relevant for non-web browser scenarios).
@@ -721,7 +726,13 @@ void BrowserCommandController::InitCommandState() {
   UpdateTabRestoreCommandState();
   command_updater_->UpdateCommandEnabled(IDC_EXIT, true);
   command_updater_->UpdateCommandEnabled(IDC_NAME_WINDOW, true);
-  command_updater_->UpdateCommandEnabled(IDC_TOGGLE_VERTICAL_TABS, true);
+  // Sumo: off while the layout pref can't change, e.g. when
+  // --disable-sumo-features=VerticalTabs forces it. Forced values hold
+  // for the whole run, so checking once per window is enough.
+  command_updater_->UpdateCommandEnabled(
+      IDC_TOGGLE_VERTICAL_TABS,
+      profile()->GetPrefs()->IsUserModifiablePreference(
+          prefs::kVerticalTabsEnabled));
   command_updater_->UpdateCommandEnabled(IDC_VERTICAL_TABS_SEND_FEEDBACK, true);
   command_updater_->UpdateCommandEnabled(
       IDC_TOGGLE_VERTICAL_TABS_EXPAND_ON_HOVER, true);
@@ -971,6 +982,15 @@ void BrowserCommandController::InitCommandState() {
   }
 
   command_updater_->UpdateCommandEnabled(IDC_SHOW_BOOKMARK_SIDE_PANEL, true);
+  command_updater_->UpdateCommandEnabled(
+      IDC_SHOW_THIRD_PARTY_LLM_SIDE_PANEL,
+      base::FeatureList::IsEnabled(features::kThirdPartyLlmPanel));
+  command_updater_->UpdateCommandEnabled(
+      IDC_CYCLE_THIRD_PARTY_LLM_PROVIDER,
+      base::FeatureList::IsEnabled(features::kThirdPartyLlmPanel));
+  command_updater_->UpdateCommandEnabled(
+      IDC_TOGGLE_SUMO_AGENT,
+      sumo::IsAgentExtension(sumo::kAgentExtensionId));
 
   if (browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL) {
     // Reading list commands.
@@ -1023,6 +1043,11 @@ void BrowserCommandController::UpdateSharedCommandsForIncognitoAvailability(
       IDC_NEW_ISOLATED_WINDOW,
       IncognitoModePrefs::IsIncognitoTypeAllowed(
           profile, IncognitoModePrefs::IncognitoModeType::kEnterprise));
+  // Sumo: New Tor window (not from Guest windows).
+  command_updater->UpdateCommandEnabled(IDC_SUMO_NEW_TOR_WINDOW,
+                                        !profile->IsGuestSession());
+  command_updater->UpdateCommandEnabled(IDC_SUMO_NEW_TOR_CONNECTION_FOR_SITE,
+                                        sumo_tor::IsTorProfile(profile));
 
   const bool forced_incognito =
       incognito_availability == policy::IncognitoModeAvailability::kForced;
