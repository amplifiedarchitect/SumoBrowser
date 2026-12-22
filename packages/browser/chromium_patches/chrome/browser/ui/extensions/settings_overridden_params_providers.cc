diff --git a/chrome/browser/ui/extensions/settings_overridden_params_providers.cc b/chrome/browser/ui/extensions/settings_overridden_params_providers.cc
index 0bf8e521b79a611b1a4f083d488c42c9914e867c..21fd4b469109e2b933655371401aee082349638a 100644
--- a/chrome/browser/ui/extensions/settings_overridden_params_providers.cc
+++ b/chrome/browser/ui/extensions/settings_overridden_params_providers.cc
@@ -17,8 +17,10 @@
 #include "base/check_deref.h"
 #include "base/check_op.h"
 #include "base/feature_list.h"
+#include "base/logging.h"
 #include "base/metrics/histogram_functions.h"
 #include "build/branding_buildflags.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
 #include "chrome/browser/extensions/extension_url_overrides.h"
 #include "chrome/browser/extensions/settings_api_helpers.h"
 #include "chrome/browser/profiles/profile.h"
@@ -324,6 +326,13 @@ std::optional<ExtensionSettingsOverriddenDialog::Params> GetNtpOverriddenParams(
     return std::nullopt;
   }
 
+  if (sumo::IsAgentExtension(extension->id())) {
+    LOG(INFO) << "sumo: Skipping settings override dialog for Sumo "
+                 "extension "
+              << extension->id();
+    return std::nullopt;
+  }
+
   // This preference tracks whether users have acknowledged the extension's
   // control, so that they are not warned twice about the same extension.
   const char* preference_name = extensions::kNtpOverridingExtensionAcknowledged;
