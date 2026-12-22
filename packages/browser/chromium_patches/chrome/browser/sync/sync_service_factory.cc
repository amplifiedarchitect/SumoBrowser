diff --git a/chrome/browser/sync/sync_service_factory.cc b/chrome/browser/sync/sync_service_factory.cc
index 467e8e56491c059ef8bf37c266fb36cc5174587a..65568c2208bb8a7536711456c066832c3aaeb870 100644
--- a/chrome/browser/sync/sync_service_factory.cc
+++ b/chrome/browser/sync/sync_service_factory.cc
@@ -13,6 +13,8 @@
 #include "base/memory/weak_ptr.h"
 #include "base/metrics/histogram_functions.h"
 #include "base/no_destructor.h"
+#include "brave/browser/sync/brave_sync_service_impl_delegate.h"
+#include "brave/components/sync/service/brave_sync_service_impl.h"
 #include "build/build_config.h"
 #include "chrome/browser/account_settings/account_setting_service_factory.h"
 #include "chrome/browser/autocomplete/aim_eligibility_service_factory.h"
@@ -46,6 +48,7 @@
 #include "chrome/browser/signin/identity_manager_factory.h"
 #include "chrome/browser/skills/skills_service_factory.h"
 #include "chrome/browser/spellchecker/spellcheck_factory.h"
+#include "chrome/browser/sumo_link/sumo_link_prefs.h"
 #include "chrome/browser/supervised_user/family_link_settings_service_factory.h"
 #include "chrome/browser/supervised_user/supervised_user_service_factory.h"
 #include "chrome/browser/sync/account_bookmark_sync_service_factory.h"
@@ -434,6 +437,10 @@ std::unique_ptr<KeyedService> BuildSyncService(
   init_params.channel = chrome::GetChannel();
   init_params.debug_identifier = profile->GetDebugName();
   init_params.os_crypt_async = g_browser_process->os_crypt_async();
+  // Sumo: sync goes to sumo-link on this PC (its port, read at each start).
+  init_params.sumo_sync_service_url = base::BindRepeating([] {
+    return sumo_link::GetSyncServiceURL(g_browser_process->local_state());
+  });
 
   bool local_sync_backend_enabled = false;
   // Only check the local sync backend pref on the supported platforms of
@@ -466,8 +473,13 @@ std::unique_ptr<KeyedService> BuildSyncService(
     AboutSigninInternalsFactory::GetForProfile(profile);
   }
 
-  auto sync_service =
-      std::make_unique<syncer::SyncServiceImpl>(std::move(init_params));
+  auto sync_service = std::make_unique<syncer::BraveSyncServiceImpl>(
+      std::move(init_params),
+      std::make_unique<syncer::BraveSyncServiceImplDelegate>(
+          DeviceInfoSyncServiceFactory::GetForProfile(profile),
+          HistoryServiceFactory::GetForProfile(
+              profile, ServiceAccessType::IMPLICIT_ACCESS)),
+      g_browser_process->os_crypt_async());
   sync_service->Initialize(CreateControllers(profile, sync_service.get()));
 
   // Notify the PasswordStore of complete initialisation to resolve a circular
