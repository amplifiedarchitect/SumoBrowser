diff --git a/chrome/browser/prefs/browser_prefs.cc b/chrome/browser/prefs/browser_prefs.cc
index 9a3e612b5203b112d7aa874489940a4b32c2bce7..100da5d6fe1f7e96f403491d4c07a95beffe4e13 100644
--- a/chrome/browser/prefs/browser_prefs.cc
+++ b/chrome/browser/prefs/browser_prefs.cc
@@ -26,6 +26,17 @@
 #include "chrome/browser/accessibility/page_colors_controller.h"
 #include "chrome/browser/accessibility/prefers_default_scrollbar_styles_prefs.h"
 #include "chrome/browser/browser_process_impl.h"
+#include "brave/components/brave_sync/brave_sync_prefs.h"
+#include "chrome/browser/sumo/core/sumo_prefs.h"
+#include "chrome/browser/sumo/customization/customization_prefs.h"
+#include "chrome/browser/sumo/server/sumo_server_prefs.h"
+#include "chrome/browser/sumo_close_warning/sumo_close_warning.h"
+#include "chrome/browser/sumo_link/sumo_link_prefs.h"
+#include "chrome/browser/sumo_whats_new/sumo_whats_new.h"
+#include "chrome/browser/sumo_notices/sumo_notices_catalog.h"
+#include "chrome/browser/sumo_privacy/sumo_automation_tab_limit.h"
+#include "chrome/browser/sumo_privacy/sumo_pref_defaults.h"
+#include "chrome/browser/sumo_tor/sumo_tor_bridges.h"
 #include "chrome/browser/chrome_content_browser_client.h"
 #include "chrome/browser/component_updater/component_updater_prefs.h"
 #include "chrome/browser/context_hub/prefs.h"
@@ -1836,6 +1847,7 @@ void RegisterLocalState(PrefRegistrySimple* registry) {
   breadcrumbs::RegisterPrefs(registry);
   browser_shutdown::RegisterPrefs(registry);
   BrowserProcessImpl::RegisterPrefs(registry);
+  sumo_server::RegisterLocalStatePrefs(registry);
   ChromeContentBrowserClient::RegisterLocalStatePrefs(registry);
 #if BUILDFLAG(CHROME_FOR_TESTING)
   chrome_for_testing::RegisterPrefs(registry);
@@ -1909,7 +1921,10 @@ void RegisterLocalState(PrefRegistrySimple* registry) {
                              base::Time(), PrefRegistry::LOSSY_PREF);
   registry->RegisterBooleanPref(
       policy::policy_prefs::kIntensiveWakeUpThrottlingEnabled, false);
-  registry->RegisterBooleanPref(prefs::kPromotionsEnabled, true);
+  // Sumo: no Google promotions by default (a "Get the Sumo app" bubble whose QR code went to
+  // google.com/chrome/go-mobile). Off here turns off the desktop-to-phone promos (the save-password/address/
+  // payment QR bubbles and the promo controller), sign-in promos, the app menu promo and promotional tabs.
+  registry->RegisterBooleanPref(prefs::kPromotionsEnabled, false);
 #if BUILDFLAG(IS_WIN) && BUILDFLAG(GOOGLE_CHROME_BRANDING)
   registry->RegisterBooleanPref(prefs::kFeatureNotificationsEnabled, true);
 #endif  // BUILDFLAG(IS_WIN) && BUILDFLAG(GOOGLE_CHROME_BRANDING)
@@ -2145,6 +2160,20 @@ void RegisterLocalState(PrefRegistrySimple* registry) {
 
   // This is intentionally last.
   RegisterLocalStatePrefsForMigration(registry);
+
+  // Sumo: the limit on tabs opened by automation (Settings > Advanced).
+  sumo_privacy::RegisterAutomationTabLimitPrefs(registry);
+
+  // Sumo: Sumo notifications (Settings > Advanced; their history).
+  sumo_link::RegisterLocalStatePrefs(registry);
+  sumo_whats_new::RegisterLocalStatePrefs(registry);
+  sumo_notices::RegisterLocalStatePrefs(registry);
+
+  // Sumo: Tor windows' bridges (Settings > Advanced > Tor).
+  sumo_tor::RegisterLocalStatePrefs(registry);
+
+  // Sumo: no Google service by default; changes defaults registered above.
+  sumo_privacy::SetLocalStatePrefDefaults(registry);
 }
 
 // Register prefs applicable to all profiles.
@@ -2263,6 +2292,7 @@ void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry,
 #if !BUILDFLAG(IS_ANDROID)
   indigo::prefs::RegisterProfilePrefs(registry);
 #endif
+  RegisterSumoPrefs(registry);
   RegisterPrefersDefaultScrollbarStylesPrefs(registry);
   RegisterSafetyHubProfilePrefs(registry);
 #if BUILDFLAG(IS_CHROMEOS)
@@ -2693,6 +2723,9 @@ void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry,
 #endif  // BUILDFLAG(IS_ANDROID)
 
   registry->RegisterBooleanPref(prefs::kStaticStorageQuotaEnabled, false);
+
+  // Sumo: no Google service by default; changes defaults registered above.
+  sumo_privacy::SetProfilePrefDefaults(registry);
 }
 
 void RegisterUserProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
@@ -2721,6 +2754,14 @@ void RegisterGeminiSettingsPrefs(user_prefs::PrefRegistrySyncable* registry) {
   registry->RegisterIntegerPref(optimization_guide::prefs::kGeminiSettings, 0);
 }
 
+void RegisterSumoPrefs(user_prefs::PrefRegistrySyncable* registry) {
+  sumo::RegisterProfilePrefs(registry);
+  sumo::RegisterCustomizationProfilePrefs(registry);
+  sumo_close_warning::RegisterProfilePrefs(registry);
+  // The sync chain's seed and state (research/sync-port-manifest.md).
+  brave_sync::Prefs::RegisterProfilePrefs(registry);
+}
+
 #if BUILDFLAG(IS_CHROMEOS)
 void RegisterSigninProfilePrefs(user_prefs::PrefRegistrySyncable* registry,
                                 std::string_view country) {
