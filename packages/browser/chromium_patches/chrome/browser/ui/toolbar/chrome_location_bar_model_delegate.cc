diff --git a/chrome/browser/ui/toolbar/chrome_location_bar_model_delegate.cc b/chrome/browser/ui/toolbar/chrome_location_bar_model_delegate.cc
index 321aabc9b2bfdcba9410f0297084d55efa1f9f75..df570e572f88583bfbf8639d7d937dc9ca9664cd 100644
--- a/chrome/browser/ui/toolbar/chrome_location_bar_model_delegate.cc
+++ b/chrome/browser/ui/toolbar/chrome_location_bar_model_delegate.cc
@@ -6,6 +6,8 @@
 
 #include "base/check.h"
 #include "base/feature_list.h"
+#include "base/strings/strcat.h"
+#include "base/strings/string_util.h"
 #include "build/build_config.h"
 #include "chrome/browser/autocomplete/autocomplete_classifier_factory.h"
 #include "chrome/browser/autocomplete/chrome_autocomplete_scheme_classifier.h"
@@ -64,9 +66,17 @@ std::u16string
 ChromeLocationBarModelDelegate::FormattedStringWithEquivalentMeaning(
     const GURL& url,
     const std::u16string& formatted_url) const {
-  return AutocompleteInput::FormattedStringWithEquivalentMeaning(
+  std::u16string text = AutocompleteInput::FormattedStringWithEquivalentMeaning(
       url, formatted_url, ChromeAutocompleteSchemeClassifier(GetProfile()),
       nullptr);
+  // Sumo: chrome:// pages show as sumo:// (typing sumo:// opens them).
+  static constexpr std::u16string_view kChromePrefix = u"chrome://";
+  if (url.SchemeIs(content::kChromeUIScheme) &&
+      base::StartsWith(text, kChromePrefix)) {
+    text = base::StrCat(
+        {u"sumo://", std::u16string_view(text).substr(kChromePrefix.size())});
+  }
+  return text;
 }
 
 bool ChromeLocationBarModelDelegate::GetURL(GURL* url) const {
