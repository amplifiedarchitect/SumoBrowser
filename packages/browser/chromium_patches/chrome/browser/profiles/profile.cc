diff --git a/chrome/browser/profiles/profile.cc b/chrome/browser/profiles/profile.cc
index fdef6f0faa0048951da19f833d493ef7bb10c5a8..134101d5efdf07457609eb2eafcef23c38c2d386 100644
--- a/chrome/browser/profiles/profile.cc
+++ b/chrome/browser/profiles/profile.cc
@@ -138,6 +138,10 @@ bool Profile::OTRProfileID::AllowsBrowserWindows() const {
                        base::CompareCase::SENSITIVE)) {
     return true;
   }
+  // Sumo: Tor windows (chrome/browser/sumo_tor/sumo_tor_profile.h).
+  if (profile_id_.starts_with("Tor::")) {
+    return true;
+  }
 #if BUILDFLAG(IS_CHROMEOS)
   if (base::StartsWith(profile_id_, kCaptivePortalOTRProfileIDPrefix,
                        base::CompareCase::SENSITIVE)) {
