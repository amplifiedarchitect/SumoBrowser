diff --git a/chrome/tools/build/mac/infoplist_strings_util.cc b/chrome/tools/build/mac/infoplist_strings_util.cc
index f52b1cf14e846bfc32b16413ea62d28da0eccf27..03fa993b40c215bd0a62b3bff444a51e094a381f 100644
--- a/chrome/tools/build/mac/infoplist_strings_util.cc
+++ b/chrome/tools/build/mac/infoplist_strings_util.cc
@@ -195,7 +195,7 @@ int main(int argc, char* const argv[]) {
         {"NSMicrophoneUsageDescription", permission_reason},
         {"NSWebBrowserPublicKeyCredentialUsageDescription", permission_reason},
 
-        {"\"Chromium Shortcut\"", chromium_shortcut_description},
+        {"\"Sumo Shortcut\"", chromium_shortcut_description},
     };
     std::string strings_file_contents_string;
     for (const auto& kv : infoplist_strings) {
