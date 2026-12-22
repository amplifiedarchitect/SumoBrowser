diff --git a/chrome/browser/profiles/chrome_browser_main_extra_parts_profiles.cc b/chrome/browser/profiles/chrome_browser_main_extra_parts_profiles.cc
index f22a092359b4d63e552142e7795b18781e19a03f..14a6be8b7786d0517baed02b377b527753a9828b 100644
--- a/chrome/browser/profiles/chrome_browser_main_extra_parts_profiles.cc
+++ b/chrome/browser/profiles/chrome_browser_main_extra_parts_profiles.cc
@@ -251,6 +251,8 @@
 #include "chrome/browser/stream_transport/transport_service_factory.h"
 #include "chrome/browser/subresource_filter/subresource_filter_profile_context_factory.h"
 #include "chrome/browser/subscription_eligibility/subscription_eligibility_service_factory.h"
+#include "chrome/browser/sumo_shields/adblock_service_factory.h"
+#include "chrome/browser/sumo_sync/sumo_sync_notifier_factory.h"
 #include "chrome/browser/supervised_user/child_accounts/child_account_service_factory.h"
 #include "chrome/browser/supervised_user/child_accounts/list_family_members_service_factory.h"
 #include "chrome/browser/supervised_user/supervised_user_metrics_service_factory.h"
@@ -705,6 +707,12 @@ void ChromeBrowserMainExtraPartsProfiles::
   ash::EnsureBrowserContextKeyedServiceFactoriesBuilt();
 #endif
 
+  // Sumo Shields: registered so the ad-block engine is built with the
+  // profile, before the first page loads.
+  sumo_shields::AdblockServiceFactory::GetInstance();
+  // Sumo Sync: wakes sync when another device of the chain commits.
+  sumo_sync::SumoSyncNotifierFactory::GetInstance();
+
 #if BUILDFLAG(ENABLE_EXTENSIONS)
   apps::EnsureBrowserContextKeyedServiceFactoriesBuilt();
   chrome_apps::EnsureBrowserContextKeyedServiceFactoriesBuilt();
