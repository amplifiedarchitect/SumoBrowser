diff --git a/chrome/browser/sync/prefs/chrome_syncable_prefs_database.cc b/chrome/browser/sync/prefs/chrome_syncable_prefs_database.cc
index 13bfd1291f53deeaccd37dc24a33b80b33893fca..6ed540fcb06fc71ade34820dd075824ec56acccb 100644
--- a/chrome/browser/sync/prefs/chrome_syncable_prefs_database.cc
+++ b/chrome/browser/sync/prefs/chrome_syncable_prefs_database.cc
@@ -460,6 +460,9 @@ enum {
   kDesktopToiOSSafetyPromoImpressionsCounter = 100392,
   kDesktopToiOSSafetyPromoOptOut = 100393,
   kReadAloudOptedIn = 100394,
+  // Sumo: keep the telemetry ID in sync with metadata/sync/enums.xml.
+  // The persisted/synced preference remains identified by its string name.
+  kPinnedThirdPartyLlmMigrationComplete = 100387,
   // See components/sync_preferences/README.md about adding new entries here.
   // vvvvv IMPORTANT! vvvvv
   // Note to the reviewer: IT IS YOUR RESPONSIBILITY to ensure that new syncable
@@ -731,6 +734,11 @@ constexpr auto kChromeSyncablePrefsAllowlist = base::MakeFixedFlatMap<
       syncer::PREFERENCES, sync_preferences::PrefSensitivity::kNone,
       sync_preferences::MergeBehavior::kNone,
       sync_preferences::WriteBehavior::kWriteToBoth}},
+    {prefs::kPinnedThirdPartyLlmMigrationComplete,
+     {syncable_prefs_ids::kPinnedThirdPartyLlmMigrationComplete,
+      syncer::PREFERENCES, sync_preferences::PrefSensitivity::kNone,
+      sync_preferences::MergeBehavior::kNone,
+      sync_preferences::WriteBehavior::kWriteToBoth}},
 #endif  // BUILDFLAG(IS_ANDROID)
 #if BUILDFLAG(ENABLE_EXTENSIONS_CORE)
     {extensions::pref_names::kPinnedExtensions,
