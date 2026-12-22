diff --git a/chrome/browser/ssl/https_upgrades_util.cc b/chrome/browser/ssl/https_upgrades_util.cc
index 7ec67d37367f89f81d02f4cc60df9d6244d74538..7a447dfd52488f50ec5d1b6c3fac26b495adb737 100644
--- a/chrome/browser/ssl/https_upgrades_util.cc
+++ b/chrome/browser/ssl/https_upgrades_util.cc
@@ -12,6 +12,7 @@
 #include "chrome/browser/ssl/chrome_security_blocking_page_factory.h"
 #include "chrome/browser/ssl/https_first_mode_settings_tracker.h"
 #include "chrome/browser/ssl/https_upgrades_interceptor.h"
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
 #include "chrome/common/chrome_features.h"
 #include "chrome/common/pref_names.h"
 #include "components/content_settings/core/common/content_settings_pattern.h"
@@ -88,6 +89,13 @@ ComputeInterstitialState(content::WebContents* web_contents, const GURL& url) {
     }
   }
 
+  // Sumo: Tor windows are HTTPS-Only, as in Tor Browser: a warning before any
+  // plain-HTTP page. .onion services are exempt (Tor encrypts them end to end;
+  // HttpsUpgradesInterceptor never upgrades them).
+  if (sumo_tor::IsTorProfile(profile) && !url.DomainIs("onion")) {
+    interstitial_state.enabled_by_pref = true;
+  }
+
   StatefulSSLHostStateDelegate* state =
       static_cast<StatefulSSLHostStateDelegate*>(
           profile->GetSSLHostStateDelegate());
