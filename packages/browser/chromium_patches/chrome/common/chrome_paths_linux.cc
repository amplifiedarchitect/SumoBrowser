diff --git a/chrome/common/chrome_paths_linux.cc b/chrome/common/chrome_paths_linux.cc
index e8dd5145349295d18019186deb8b8448c711f539..8bb867a7ee5e4acfeca9990b7701eadb2a05ad58 100644
--- a/chrome/common/chrome_paths_linux.cc
+++ b/chrome/common/chrome_paths_linux.cc
@@ -96,7 +96,7 @@ bool GetDefaultUserDataDirectory(base::FilePath* result) {
 #elif BUILDFLAG(GOOGLE_CHROME_BRANDING)
   std::string data_dir_basename = "google-chrome";
 #else
-  std::string data_dir_basename = "chromium";
+  std::string data_dir_basename = "browser-os";
 #endif
   // LINT.ThenChange(//chrome/installer/linux/snap/build.py:ConfigDirName)
   *result = config_dir.Append(data_dir_basename + GetChannelSuffixForDataDir());
