diff --git a/chrome/browser/net/proxy_config_monitor.cc b/chrome/browser/net/proxy_config_monitor.cc
index 606a0cd81b813055910b60a2f55421f0debadd75..731bdbf9e048457f7ad0e087ed15393811bf0411 100644
--- a/chrome/browser/net/proxy_config_monitor.cc
+++ b/chrome/browser/net/proxy_config_monitor.cc
@@ -12,6 +12,7 @@
 #include "build/chromeos_buildflags.h"
 #include "chrome/browser/browser_process.h"
 #include "chrome/browser/net/proxy_service_factory.h"
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
 #include "chrome/browser/policy/profile_policy_connector.h"
 #include "chrome/browser/profiles/profile.h"
 #include "components/enterprise/buildflags/buildflags.h"
@@ -68,8 +69,14 @@ ProxyConfigMonitor::ProxyConfigMonitor(Profile* profile,
             enterprise_proxy_service, record_affiliation_metrics);
   }
 
-  proxy_config_service_ = ProxyServiceFactory::CreateProxyConfigService(
-      pref_proxy_config_tracker_.get(), profile);
+  // Sumo: a Tor window's profile only ever talks to the local tor (a fixed
+  // SOCKS5 proxy that no pref, policy or extension can change).
+  if (sumo_tor::IsTorProfile(profile)) {
+    proxy_config_service_ = sumo_tor::CreateTorProxyConfigService();
+  } else {
+    proxy_config_service_ = ProxyServiceFactory::CreateProxyConfigService(
+        pref_proxy_config_tracker_.get(), profile);
+  }
 
   proxy_config_service_->AddObserver(this);
 }
