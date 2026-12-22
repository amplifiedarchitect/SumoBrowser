diff --git a/chrome/browser/extensions/external_provider_impl.cc b/chrome/browser/extensions/external_provider_impl.cc
index ba8b69a1b094c86d659991b5f2d73bede372ae13..b714d42a9cb9066131ad0cf56ac2a7b79ff48295 100644
--- a/chrome/browser/extensions/external_provider_impl.cc
+++ b/chrome/browser/extensions/external_provider_impl.cc
@@ -32,6 +32,8 @@
 #include "chrome/browser/browser_features.h"
 #include "chrome/browser/browser_process.h"
 #include "chrome/browser/browser_process_platform_part.h"
+#include "chrome/browser/sumo/core/sumo_switches.h"
+#include "chrome/browser/sumo/extensions/sumo_extension_loader.h"
 #include "chrome/browser/extensions/extension_management.h"
 #include "chrome/browser/extensions/extension_migrator.h"
 #include "chrome/browser/extensions/external_component_loader.h"
@@ -549,7 +551,7 @@ void ExternalProviderImpl::RetrieveExtensionsFromPrefs(
       }
       external_file_extensions->emplace_back(
           extension_id, version, path, crx_location_, creation_flags,
-          auto_acknowledge_, install_immediately_);
+          auto_acknowledge_, install_immediately_, external_install_priority_);
     } else {                       // if (external_update_url)
       CHECK(external_update_url);  // Checking of keys above ensures this.
       if (download_location_ == ManifestLocation::kInvalidLocation) {
@@ -967,6 +969,44 @@ void ExternalProviderImpl::CreateExternalProviders(
     provider_list->push_back(std::move(initial_external_extensions_provider));
   }
 #endif  // BUILDFLAG(ENABLE_EXTENSIONS)
+
+  // Add Sumo external extension loader
+  // This loader supports both bundled CRX files (for immediate install) and
+  // remote configuration (for updates). Bundled extensions are tried first.
+  auto sumo_loader =
+      base::MakeRefCounted<sumo::SumoExtensionLoader>(profile);
+
+  // Allow custom config URL via command line
+  if (base::CommandLine::ForCurrentProcess()->HasSwitch(
+          sumo::kExtensionsUrl)) {
+    std::string config_url =
+        base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
+            sumo::kExtensionsUrl);
+    GURL url(config_url);
+    if (url.is_valid()) {
+      sumo_loader->SetConfigUrl(url);
+    }
+  }
+
+  // Allow disabling via command line flag if needed
+  if (!base::CommandLine::ForCurrentProcess()->HasSwitch(
+          sumo::kDisableExtensions)) {
+    // Use kExternalComponent for all Sumo extensions - higher privilege
+    // level, consistent location for both bundled CRX and remote URL installs.
+    auto sumo_provider = std::make_unique<ExternalProviderImpl>(
+        service, sumo_loader, profile,
+        ManifestLocation::kExternalComponent,  // CRX location (bundled)
+        ManifestLocation::kExternalComponent,  // Download location (remote)
+        Extension::WAS_INSTALLED_BY_DEFAULT);
+    sumo_provider->set_auto_acknowledge(true);
+    sumo_provider->set_allow_updates(true);
+    sumo_provider->set_install_immediately(true);
+    // Bundled files are needed for the first-run handoff. Raise only this local
+    // install's scheduling urgency, keeping default-install provenance intact.
+    sumo_provider->set_external_install_priority(
+        ExternalInstallPriority::kForeground);
+    provider_list->push_back(std::move(sumo_provider));
+  }
 }
 
 }  // namespace extensions
