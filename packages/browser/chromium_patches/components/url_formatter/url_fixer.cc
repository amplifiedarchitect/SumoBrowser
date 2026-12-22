diff --git a/components/url_formatter/url_fixer.cc b/components/url_formatter/url_fixer.cc
index c3e9422938e9333655180f3aab8ef8fa87a600d5..ea259ba976c5143105e06be985750a4596b5d2c1 100644
--- a/components/url_formatter/url_fixer.cc
+++ b/components/url_formatter/url_fixer.cc
@@ -39,6 +39,8 @@ namespace {
 
 // Hardcode these constants to avoid dependences on //chrome and //content.
 const char kChromeUIScheme[] = "chrome";
+// Sumo: typed sumo:// URLs mean chrome:// pages, as about: does.
+const char kSumoUIScheme[] = "sumo";
 const char kDevToolsScheme[] = "devtools";
 const char kChromeUIDefaultHost[] = "version";
 const char kViewSourceScheme[] = "view-source";
@@ -446,7 +448,8 @@ std::string SegmentURLInternal(std::string* text, url::Parsed* parts) {
       (*text)[semicolon] = ':';
       if (GetValidScheme(*text, &parts->scheme, &scheme) &&
           (url::IsStandard(scheme) || scheme == url::kAboutScheme ||
-           scheme == kChromeUIScheme || scheme == url::kFileScheme)) {
+           scheme == kChromeUIScheme || scheme == kSumoUIScheme ||
+           scheme == url::kFileScheme)) {
         found_scheme = true;
       } else {
         (*text)[semicolon] = ';';
@@ -462,7 +465,8 @@ std::string SegmentURLInternal(std::string* text, url::Parsed* parts) {
   // Proceed with about, chrome, and devtools schemes,
   // but not file or nonstandard schemes.
   if ((scheme != url::kAboutScheme) && (scheme != kChromeUIScheme) &&
-      (scheme != kDevToolsScheme) && !url::IsStandard(scheme)) {
+      (scheme != kSumoUIScheme) && (scheme != kDevToolsScheme) &&
+      !url::IsStandard(scheme)) {
     return scheme;
   }
 
@@ -614,12 +618,14 @@ GURL FixupURLInternal(const std::string& text,
   }
 
   // For some schemes whose layouts we understand, we rebuild the URL.
-  bool chrome_url =
-      (scheme == url::kAboutScheme) || (scheme == kChromeUIScheme);
+  bool chrome_url = (scheme == url::kAboutScheme) ||
+                    (scheme == kChromeUIScheme) || (scheme == kSumoUIScheme);
   bool devtools_url = (scheme == kDevToolsScheme);
   if (chrome_url || devtools_url || url::IsStandard(scheme)) {
-    // Replace the about: scheme with the chrome: scheme.
-    std::string url(scheme == url::kAboutScheme ? kChromeUIScheme : scheme);
+    // Replace the about: (and Sumo's sumo:) scheme with the chrome: scheme.
+    std::string url(
+        (scheme == url::kAboutScheme || scheme == kSumoUIScheme) ? kChromeUIScheme
+                                                                  : scheme);
     url.append(url::kStandardSchemeSeparator);
 
     // We need to check whether the |username| is valid because it is our
@@ -742,7 +748,9 @@ bool IsEquivalentScheme(std::string_view scheme1,
                         std::string_view scheme2) {
   return scheme1 == scheme2 ||
          (scheme1 == url::kAboutScheme && scheme2 == kChromeUIScheme) ||
-         (scheme1 == kChromeUIScheme && scheme2 == url::kAboutScheme);
+         (scheme1 == kChromeUIScheme && scheme2 == url::kAboutScheme) ||
+         (scheme1 == kSumoUIScheme && scheme2 == kChromeUIScheme) ||
+         (scheme1 == kChromeUIScheme && scheme2 == kSumoUIScheme);
 }
 
 }  // namespace url_formatter
