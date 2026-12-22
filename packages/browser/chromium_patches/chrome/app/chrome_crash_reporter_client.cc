diff --git a/chrome/app/chrome_crash_reporter_client.cc b/chrome/app/chrome_crash_reporter_client.cc
index bbf25eea801db4991d26e0e4f30839672efb9a28..c5a2cd292d20fbb9f9bc179555e52ae67cbc34ea 100644
--- a/chrome/app/chrome_crash_reporter_client.cc
+++ b/chrome/app/chrome_crash_reporter_client.cc
@@ -22,6 +22,7 @@
 #include "base/strings/utf_string_conversions.h"
 #include "build/branding_buildflags.h"
 #include "build/build_config.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
 #include "chrome/common/channel_info.h"
 #include "chrome/common/chrome_paths.h"
 #include "chrome/common/chrome_paths_internal.h"
@@ -147,24 +148,24 @@ void ChromeCrashReporterClient::GetProductInfo(ProductInfo* product_info) {
 #if BUILDFLAG(IS_ANDROID)
   // LINT.IfChange(AndroidCrashProductName)
   product_name = base::android::device_info::is_desktop()
-                     ? "Chrome_Android_Desktop"
-                     : "Chrome_Android";
+                     ? "Sumo_Android_Desktop"
+                     : "Sumo_Android";
   // LINT.ThenChange(
   //   //chrome/android/java/src/org/chromium/chrome/browser/crash/ChromePureJavaExceptionReporter.java:AndroidCrashProductName,
   //   //components/minidump_uploader/rewrite_minidumps_as_mimes.cc:AndroidCrashProductName
   // )
 #elif BUILDFLAG(IS_CHROMEOS)
-  product_name = "Chrome_ChromeOS";
+  product_name = "Sumo_ChromeOS";
 #elif BUILDFLAG(IS_LINUX)
 #if defined(ADDRESS_SANITIZER)
-  product_name = "Chrome_Linux_ASan";
+  product_name = "Sumo_Linux_ASan";
 #else
-  product_name = "Chrome_Linux";
+  product_name = "Sumo_Linux";
 #endif  // defined(ADDRESS_SANITIZER)
 #elif BUILDFLAG(IS_MAC)
-  product_name = "Chrome_Mac";
+  product_name = "Sumo_Mac";
 #elif BUILDFLAG(IS_WIN)
-  product_name = "Chrome";
+  product_name = "Sumo";
 #else
   NOTREACHED();
 #endif
@@ -196,42 +197,8 @@ bool ChromeCrashReporterClient::IsRunningUnattended() {
 }
 
 bool ChromeCrashReporterClient::GetCollectStatsConsent() {
-#if BUILDFLAG(GOOGLE_CHROME_BRANDING)
-  bool is_official_chrome_build = true;
-#else
-  bool is_official_chrome_build = false;
-#endif
-
-#if BUILDFLAG(IS_CHROMEOS)
-  bool is_guest_session = base::CommandLine::ForCurrentProcess()->HasSwitch(
-      ash::switches::kGuestSession);
-  bool is_stable_channel =
-      chrome::GetChannel() == version_info::Channel::STABLE;
-
-  if (is_guest_session && is_stable_channel) {
-    VLOG(1) << "GetCollectStatsConsent(): is_guest_session " << is_guest_session
-            << " && is_stable_channel " << is_stable_channel
-            << " so returning false";
-    return false;
-  }
-#endif  // BUILDFLAG(IS_CHROMEOS)
-
-#if BUILDFLAG(IS_ANDROID)
-  // TODO(jcivelli): we should not initialize the crash-reporter when it was not
-  // enabled. Right now if it is disabled we still generate the minidumps but we
-  // do not upload them.
-  return is_official_chrome_build;
-#else   // !BUILDFLAG(IS_ANDROID)
-  if (!is_official_chrome_build) {
-    VLOG(1) << "GetCollectStatsConsent(): is_official_chrome_build is false "
-            << "so returning false";
-    return false;
-  }
-  bool settings_consent = GoogleUpdateSettings::GetCollectStatsConsent();
-  VLOG(1) << "GetCollectStatsConsent(): settings_consent: " << settings_consent
-          << " so returning that";
-  return settings_consent;
-#endif  // BUILDFLAG(IS_ANDROID)
+  // Enable crash reporting.
+  return true;
 }
 
 // ChromeOS relies on the system crash_reporter (via kernel core_pattern) to
@@ -289,3 +256,7 @@ bool ChromeCrashReporterClient::WriteUserStreamData(
   }
   return user_streams_->Write(user_stream_type, data);
 }
+
+std::string ChromeCrashReporterClient::GetUploadUrl() {
+  return sumo::kSentryMinidumpUrl;
+}
