diff --git a/chrome/browser/profiles/off_the_record_profile_impl.cc b/chrome/browser/profiles/off_the_record_profile_impl.cc
index 1d1fa82c0d5186ece992261566441f2288a9600f..0453f7144aab46cd808840e81d03b347594e0632 100644
--- a/chrome/browser/profiles/off_the_record_profile_impl.cc
+++ b/chrome/browser/profiles/off_the_record_profile_impl.cc
@@ -46,6 +46,7 @@
 #include "chrome/browser/profiles/keep_alive/scoped_profile_keep_alive.h"
 #include "chrome/browser/profiles/profile_key.h"
 #include "chrome/browser/profiles/profile_metrics.h"
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
 #include "chrome/browser/reader_mode/profile_utils.h"
 #include "chrome/browser/signin/identity_manager_factory.h"
 #include "chrome/browser/ssl/stateful_ssl_host_state_delegate_factory.h"
@@ -131,6 +132,14 @@ profile_metrics::BrowserProfileType ComputeOffTheRecordProfileType(
     const Profile* parent_profile) {
   CHECK(!parent_profile->IsOffTheRecord(), base::NotFatalUntil::M162);
 
+  // Sumo: a Tor window is private like Incognito (theme, no history, the
+  // Incognito behaviors); see chrome/browser/sumo_tor/sumo_tor_profile.h.
+  if (sumo_tor::IsTorProfileId(otr_profile_id) &&
+      profile_metrics::GetBrowserProfileType(parent_profile) ==
+          profile_metrics::BrowserProfileType::kRegular) {
+    return profile_metrics::BrowserProfileType::kIncognito;
+  }
+
   if (otr_profile_id != Profile::OTRProfileID::PrimaryID()) {
     return profile_metrics::BrowserProfileType::kOtherOffTheRecordProfile;
   }
