diff --git a/chrome/browser/browser_features.cc b/chrome/browser/browser_features.cc
index e10ec800c5cef636cd71346a23bd561382c13d72..333e267135dad1592d3c454c8737dc71872add53 100644
--- a/chrome/browser/browser_features.cc
+++ b/chrome/browser/browser_features.cc
@@ -34,6 +34,13 @@ BASE_FEATURE(kBookmarkTriggerForPreconnect, base::FEATURE_ENABLED_BY_DEFAULT);
 // crbug.com/413259638 for more details of Bookmark triggered prefetching.
 BASE_FEATURE(kBookmarkTriggerForPrefetch, base::FEATURE_DISABLED_BY_DEFAULT);
 
+// Enables Sumo alpha features.
+BASE_FEATURE(kSumoAlphaFeatures, base::FEATURE_DISABLED_BY_DEFAULT);
+
+// Enables Sumo keyboard shortcuts (Option+K, Option+L, Option+A, etc.).
+// Disable this on keyboards where Option+letter produces special characters.
+BASE_FEATURE(kSumoKeyboardShortcuts, base::FEATURE_ENABLED_BY_DEFAULT);
+
 // Enables Certificate Transparency on Desktop and Android Browser (CT is
 // disabled in Android Webview, see aw_browser_context.cc).
 // Enabling CT enforcement requires maintaining a log policy, and the ability to
