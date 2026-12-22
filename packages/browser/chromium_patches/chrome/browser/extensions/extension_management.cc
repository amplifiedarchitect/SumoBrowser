diff --git a/chrome/browser/extensions/extension_management.cc b/chrome/browser/extensions/extension_management.cc
index 1245788078fc00e9a2069e0b6da1838aba573961..e1d0949fa51829f0d485585fc0c8a63cc6520098 100644
--- a/chrome/browser/extensions/extension_management.cc
+++ b/chrome/browser/extensions/extension_management.cc
@@ -25,6 +25,8 @@
 #include "base/values.h"
 #include "base/version.h"
 #include "build/chromeos_buildflags.h"
+#include "chrome/browser/browser_features.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
 #include "chrome/browser/enterprise/util/managed_browser_utils.h"
 #include "chrome/browser/extensions/cws_info_service_factory.h"
 #include "chrome/browser/extensions/extension_management_constants.h"
@@ -329,6 +331,15 @@ bool ExtensionManagement::IsUpdateUrlOverridden(const ExtensionId& id) {
 }
 
 GURL ExtensionManagement::GetEffectiveUpdateURL(const Extension& extension) {
+  // Sumo: catalog extensions always update from the product manifest,
+  // even when the CRX omits update_url. Choose the
+  // channel here so mid-session flips apply on the next update check.
+  if (sumo::IsAgentExtension(extension.id())) {
+    return GURL(base::FeatureList::IsEnabled(features::kSumoAlphaFeatures)
+                    ? sumo::kSumoAlphaUpdateUrl
+                    : sumo::kSumoUpdateUrl);
+  }
+
   if (IsUpdateUrlOverridden(extension.id())) {
     DCHECK(!extension.was_installed_by_default())
         << "Update URL should not be overridden for default-installed "
@@ -692,6 +703,7 @@ ExtensionIdSet ExtensionManagement::GetForcePinnedList() const {
       force_pinned_list.insert(entry.first);
     }
   }
+
   return force_pinned_list;
 }
 
