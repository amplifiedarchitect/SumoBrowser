diff --git a/chrome/browser/ssl/https_upgrades_interceptor.cc b/chrome/browser/ssl/https_upgrades_interceptor.cc
index 0f8880830cad17a065456f4badc00a61ce9ef344..37bcdb68099de072d747c5cdbc32996071bf7c5e 100644
--- a/chrome/browser/ssl/https_upgrades_interceptor.cc
+++ b/chrome/browser/ssl/https_upgrades_interceptor.cc
@@ -18,6 +18,8 @@
 #include "chrome/browser/ssl/https_first_mode_settings_tracker.h"
 #include "chrome/browser/ssl/https_only_mode_tab_helper.h"
 #include "chrome/browser/ssl/https_upgrades_util.h"
+#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
 #include "chrome/common/chrome_features.h"
 #include "chrome/common/pref_names.h"
 #include "components/captive_portal/core/buildflags.h"
@@ -364,6 +366,16 @@ void HttpsUpgradesInterceptor::MaybeCreateLoader(
     return;
   }
 
+  // Sumo: .onion services are end-to-end encrypted by Tor and rarely have an
+  // HTTPS certificate; http://*.onion is not upgraded or warned about (it only
+  // loads in Tor windows, chrome/browser/ui/sumo_tor).
+  if (tentative_resource_request.url.host().ends_with(".onion")) {
+    RecordNavigationRequestSecurityLevel(
+        NavigationRequestSecurityLevel::kNonUniqueHostname);
+    std::move(callback).Run({});
+    return;
+  }
+
   // For non-strict modes (and Incognito), skip attempting to upgrade non-unique
   // hostnames as they can't get publicly-trusted certificates.
   //
@@ -569,6 +581,17 @@ void HttpsUpgradesInterceptor::MaybeCreateLoaderOnHstsQueryCompleted(
     return;
   }
 
+  // Sumo Shields: the HTTPS upgrade is one of Shields' switches. Off for this
+  // site (its own switch or the default in Settings, or Shields off there), a
+  // plain-HTTP page loads as it is. Tor windows stay HTTPS-Only.
+  if (!sumo_tor::IsTorProfile(profile) &&
+      !sumo_shields::IsCategoryOnForHost(
+          profile->GetPrefs(), url.host(),
+          sumo_shields::Category::kHttpsUpgrade)) {
+    std::move(callback).Run({});
+    return;
+  }
+
   // Then check whether the host has been allowlisted by the user (or by a
   // previous upgrade attempt failing).
   // TODO(crbug.com/40248833): Distinguish HTTPS-First Mode and HTTPS-Upgrades
