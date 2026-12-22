diff --git a/chrome/browser/ui/toolbar/toolbar_pref_names.h b/chrome/browser/ui/toolbar/toolbar_pref_names.h
index 022afcfd2ef111acc755240946fdc30cc22150fb..4da85e259f67b0c28812d1925df40f5e52a69281 100644
--- a/chrome/browser/ui/toolbar/toolbar_pref_names.h
+++ b/chrome/browser/ui/toolbar/toolbar_pref_names.h
@@ -39,6 +39,10 @@ inline constexpr char kTtcAutoPinnedMigration[] =
 inline constexpr char kGlicSmartSelectionAutoPinnedMigration[] =
     "toolbar.glic_smart_selection_auto_pinned_migration";
 
+// Indicates whether Third Party LLM has been migrated to the new toolbar container.
+inline constexpr char kPinnedThirdPartyLlmMigrationComplete[] =
+    "toolbar.pinned_third_party_llm_migration_complete";
+
 }  // namespace prefs
 
 namespace toolbar {
