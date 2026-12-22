diff --git a/chrome/common/pref_names.h b/chrome/common/pref_names.h
index 86920468b63b618e4ae7383424047f1a9cfd46a7..41ecc308d0cd13d5eeae170d20b6348ecdca1cfb 100644
--- a/chrome/common/pref_names.h
+++ b/chrome/common/pref_names.h
@@ -817,6 +817,8 @@ inline constexpr char kImportDialogSavedPasswords[] =
     "import_dialog_saved_passwords";
 inline constexpr char kImportDialogSearchEngine[] =
     "import_dialog_search_engine";
+inline constexpr char kImportDialogExtensions[] = "import_dialog_extensions";
+inline constexpr char kImportDialogCookies[] = "import_dialog_cookies";
 
 // Profile avatar and name
 inline constexpr char kProfileAvatarIndex[] = "profile.avatar_index";
@@ -3166,6 +3168,9 @@ inline constexpr char kCpuPerformanceTierOverride[] =
 // Value indicating that the CPU performance tier has not been overridden.
 inline constexpr int kCpuPerformanceTierOverrideNone = -1;
 
+// NOTE: Other Sumo prefs have been moved to
+// chrome/browser/sumo/core/sumo_prefs.h
+
 }  // namespace prefs
 
 #endif  // CHROME_COMMON_PREF_NAMES_H_
