diff --git a/chrome/browser/ui/side_panel/side_panel_prefs.cc b/chrome/browser/ui/side_panel/side_panel_prefs.cc
index f3c693711f64c5056c31491307973c0b95067efe..82bd3b5ffd4f6bfdbe168cd8c0647bd0c924ab67 100644
--- a/chrome/browser/ui/side_panel/side_panel_prefs.cc
+++ b/chrome/browser/ui/side_panel/side_panel_prefs.cc
@@ -6,6 +6,7 @@
 
 #include <optional>
 
+#include "base/feature_list.h"
 #include "base/feature_list.h"
 #include "base/i18n/rtl.h"
 #include "base/values.h"
@@ -14,6 +15,7 @@
 #include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
 #include "chrome/browser/ui/browser_window/public/profile_browser_collection.h"
 #include "chrome/browser/ui/side_panel/side_panel_entry_id.h"
+#include "chrome/browser/ui/ui_features.h"
 #include "chrome/common/pref_names.h"
 #include "chrome/grit/generated_resources.h"
 #include "components/contextual_tasks/public/features.h"
@@ -32,6 +34,15 @@
 
 namespace side_panel_prefs {
 
+namespace {
+
+constexpr char kThirdPartyLlmProvidersPref[] =
+    "sumo.third_party_llm.providers";
+constexpr char kThirdPartyLlmSelectedProviderPref[] =
+    "sumo.third_party_llm.selected_provider";
+
+}  // namespace
+
 void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
   registry->RegisterDictionaryPref(prefs::kSidePanelIdToWidth);
 
@@ -58,6 +69,11 @@ void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
       contextual_tasks_alignment);
   registry->RegisterDictionaryPref(prefs::kSidePanelAlignmentOverrides,
                                    std::move(alignment_overrides));
+
+  if (base::FeatureList::IsEnabled(features::kThirdPartyLlmPanel)) {
+    registry->RegisterListPref(kThirdPartyLlmProvidersPref);
+    registry->RegisterIntegerPref(kThirdPartyLlmSelectedProviderPref, 0);
+  }
 #endif
 }
 
