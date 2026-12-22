diff --git a/chrome/browser/chrome_content_browser_client_navigation_throttles.cc b/chrome/browser/chrome_content_browser_client_navigation_throttles.cc
index 0a69955f0619d1f7c451d03d4534cab7f30c904b..3b1ec324d92c9f242245809ca8b7fe23765d40aa 100644
--- a/chrome/browser/chrome_content_browser_client_navigation_throttles.cc
+++ b/chrome/browser/chrome_content_browser_client_navigation_throttles.cc
@@ -100,6 +100,7 @@
 
 #else  // BUILDFLAG(IS_ANDROID)
 #include "chrome/browser/background/background_contents_navigation_throttle.h"
+#include "chrome/browser/sumo/onboarding/sumo_onboarding.h"
 #include "chrome/browser/devtools/devtools_navigation_throttle.h"
 #include "chrome/browser/page_info/web_view_side_panel_throttle.h"
 #include "chrome/browser/themes/theme_service_factory.h"
@@ -308,6 +309,12 @@ void CreateAndAddChromeThrottlesForNavigation(
     // NavigationThrottleRegistry::AddThrottle().
     page_load_metrics::MetricsNavigationThrottle::CreateAndAdd(registry);
 
+#if !BUILDFLAG(IS_ANDROID)
+    // Native onboarding owns the transition into the browsing window. Block
+    // the legacy renderer handoff until extension readiness has been handled.
+    SumoOnboarding::MaybeCreateNavigationThrottle(registry);
+#endif
+
     // Appends the X-Geo header to the navigation request if needed.
     if (auto throttle =
             GeolocationNavigationThrottle::MaybeCreateThrottleFor(registry)) {
