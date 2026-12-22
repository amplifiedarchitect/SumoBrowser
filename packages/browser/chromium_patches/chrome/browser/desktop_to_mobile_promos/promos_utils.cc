diff --git a/chrome/browser/desktop_to_mobile_promos/promos_utils.cc b/chrome/browser/desktop_to_mobile_promos/promos_utils.cc
index 4383d3497bc2c48744852b0f0cb2424ec4db5ff5..939ec8c1b7f4f92af4381f75a8cc34b9b7848a0b 100644
--- a/chrome/browser/desktop_to_mobile_promos/promos_utils.cc
+++ b/chrome/browser/desktop_to_mobile_promos/promos_utils.cc
@@ -212,17 +212,10 @@ bool VerifySyncingDatatypes(const syncer::SyncService& sync_service,
 }
 
 // Checks whether promos in general can currently be shown.
-bool CanShowPromos() {
-// Don't show the promo if the local state exists and `kPromotionsEnabled` is
-// false (likely overridden by policy). `kPromotionsEnabled` does not exist on
-// Android.
-#if !BUILDFLAG(IS_ANDROID)
-  PrefService* local_state = g_browser_process->local_state();
-  if (local_state && !local_state->GetBoolean(prefs::kPromotionsEnabled)) {
-    return false;
-  }
-#endif  // !BUILDFLAG(IS_ANDROID)
-  return true;
+// Sumo: only the bubble's own profile switch counts (off by default).
+bool CanShowPromos(Profile* profile) {
+  return profile &&
+         profile->GetPrefs()->GetBoolean(promos_prefs::kSumoMobilePromoEnabled);
 }
 
 // RecordIOSDesktopPromoShownHistogram records which impression (count) was
@@ -345,6 +338,8 @@ IOSPromoPrefsConfig::IOSPromoPrefsConfig(PromoType promo_type) {
 
 // Registers profile prefs. New promos should add themselves to this function.
 void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
+  // Sumo: not synced.
+  registry->RegisterBooleanPref(promos_prefs::kSumoMobilePromoEnabled, false);
   registry->RegisterTimePref(
       promos_prefs::kDesktopToiOSPasswordPromoLastImpressionTimestamp,
       base::Time(), user_prefs::PrefRegistrySyncable::SYNCABLE_PREF);
@@ -480,7 +475,7 @@ bool IsIOSDesktopPromoAllowedByGlobalImpressions(Profile* profile) {
 bool ShouldShowIOSDesktopPromo(Profile* profile,
                                const syncer::SyncService* sync_service,
                                PromoType promo_type) {
-  if (!CanShowPromos()) {
+  if (!CanShowPromos(profile)) {
     return false;
   }
 
