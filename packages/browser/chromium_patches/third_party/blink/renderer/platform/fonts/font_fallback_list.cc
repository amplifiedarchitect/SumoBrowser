diff --git a/third_party/blink/renderer/platform/fonts/font_fallback_list.cc b/third_party/blink/renderer/platform/fonts/font_fallback_list.cc
index d778a7bc0db21fc3a18e4388c772ce54cf919b34..b16790a088ec0d60bc325a4e6bbee72ab9533051 100644
--- a/third_party/blink/renderer/platform/fonts/font_fallback_list.cc
+++ b/third_party/blink/renderer/platform/fonts/font_fallback_list.cc
@@ -180,6 +180,20 @@ FontFallbackList::DeterminePrimarySimpleFontDataCore(
           /*is_generic_family_or_last_resort=*/true};
 }
 
+namespace {
+SumoAllowFontFamilyCallback g_sumo_allow_font_family = nullptr;
+}  // namespace
+
+void SetSumoAllowFontFamilyCallback(SumoAllowFontFamilyCallback callback) {
+  g_sumo_allow_font_family = callback;
+}
+
+bool SumoAllowFontFamily(const ExecutionContext* context,
+                         const AtomicString& family_name) {
+  return !g_sumo_allow_font_family ||
+         g_sumo_allow_font_family(context, family_name);
+}
+
 FontFallbackList::FontDataEntry FontFallbackList::GetFontData(
     const FontDescription& font_description) {
   const FontFamily* curr_family = &font_description.Family();
@@ -205,6 +219,12 @@ FontFallbackList::FontDataEntry FontFallbackList::GetFontData(
     if (!result && !curr_family->FamilyName().empty()) {
       result = FontCache::Get().GetFontData(font_description,
                                             curr_family->FamilyName());
+      // Sumo Shields: an installed font the page may not see reads as absent.
+      if (result && !curr_family->FamilyIsGeneric() &&
+          !SumoAllowFontFamily(font_selector_->GetExecutionContext(),
+                               curr_family->FamilyName())) {
+        result = nullptr;
+      }
     }
     if (result) {
       return FontDataEntry{result, curr_family->FamilyIsGeneric()};
