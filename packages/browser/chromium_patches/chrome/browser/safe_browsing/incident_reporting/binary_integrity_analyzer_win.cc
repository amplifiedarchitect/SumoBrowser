diff --git a/chrome/browser/safe_browsing/incident_reporting/binary_integrity_analyzer_win.cc b/chrome/browser/safe_browsing/incident_reporting/binary_integrity_analyzer_win.cc
index ae9775564c91ae93d149a3db560a03695a3a6f4a..8744f87fccc64bd55dd9bd9d54599bd19e713f71 100644
--- a/chrome/browser/safe_browsing/incident_reporting/binary_integrity_analyzer_win.cc
+++ b/chrome/browser/safe_browsing/incident_reporting/binary_integrity_analyzer_win.cc
@@ -24,7 +24,7 @@ namespace safe_browsing {
 
 std::vector<base::FilePath> GetCriticalBinariesPath() {
   static constexpr auto kUnversionedFiles = std::to_array({
-      FILE_PATH_LITERAL("chrome.exe"),
+      FILE_PATH_LITERAL("sumo.exe"),
   });
   static constexpr auto kVersionedFiles = std::to_array({
       FILE_PATH_LITERAL("chrome.dll"),
