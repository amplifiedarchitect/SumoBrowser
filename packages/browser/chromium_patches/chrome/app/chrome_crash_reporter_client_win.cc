diff --git a/chrome/app/chrome_crash_reporter_client_win.cc b/chrome/app/chrome_crash_reporter_client_win.cc
index 623a6c0ca8e4da89413ebcf486b50ce0dbff9632..94ccb2bd59cd680d2e828bfa39aafd3267d0d89f 100644
--- a/chrome/app/chrome_crash_reporter_client_win.cc
+++ b/chrome/app/chrome_crash_reporter_client_win.cc
@@ -32,6 +32,11 @@
 #include "components/crash/core/app/crashpad.h"
 #include "components/version_info/channel.h"
 
+namespace {
+// Sumo: crash dumps stay local; no upload URL means nothing is uploaded.
+constexpr char kSentryMinidumpUrl[] = "";
+}  // namespace
+
 ChromeCrashReporterClient::ChromeCrashReporterClient() = default;
 
 ChromeCrashReporterClient::~ChromeCrashReporterClient() = default;
@@ -100,9 +105,8 @@ void ChromeCrashReporterClient::GetProductInfo(ProductInfo* product_info) {
   GetProductNameAndVersion(exe_file, &product_name, &version, &special_build,
                            &channel_name);
 
-  *product_info =
-      ProductInfo(base::WideToUTF8(product_name), base::WideToUTF8(version),
-                  base::WideToUTF8(channel_name));
+  *product_info = ProductInfo("Sumo", base::WideToUTF8(version),
+                             base::WideToUTF8(channel_name));
 }
 
 bool ChromeCrashReporterClient::GetShouldDumpLargerDumps() {
@@ -153,7 +157,8 @@ bool ChromeCrashReporterClient::IsRunningUnattended() {
 }
 
 bool ChromeCrashReporterClient::GetCollectStatsConsent() {
-  return install_static::GetCollectStatsConsent();
+  // Enable crash reporting.
+  return true;
 }
 
 bool ChromeCrashReporterClient::GetCollectStatsInSample() {
@@ -236,3 +241,7 @@ std::wstring ChromeCrashReporterClient::GetWerRuntimeExceptionModule() {
   // file_start points to the start of the filename in the elf_dir buffer.
   return std::wstring(elf_dir, file_start).append(kWerDll);
 }
+
+std::string ChromeCrashReporterClient::GetUploadUrl() {
+  return kSentryMinidumpUrl;
+}
