diff --git a/chrome/common/webui_url_constants.h b/chrome/common/webui_url_constants.h
index 110a53af00344d9086d5ae2110fa02b07c94dd26..3e3495d8f95bf329d1c1c75b8361f14831cd49d2 100644
--- a/chrome/common/webui_url_constants.h
+++ b/chrome/common/webui_url_constants.h
@@ -31,7 +31,14 @@ namespace chrome {
 // Not all components have corresponding URLs and vice versa. Only add as
 // needed.
 // Please keep in alphabetical order, with OS/feature specific sections below.
+// Sumo: chrome:// pages show as sumo:// in the address bar, and a sumo:// URL
+// opens the chrome:// page (url_fixer.cc, chrome_content_browser_client.cc).
+inline constexpr char kSumoUIScheme[] = "sumo";
 inline constexpr char kChromeUIAboutHost[] = "about";
+inline constexpr char kChromeUISumoOnboardingHost[] =
+    "sumo-onboarding";
+inline constexpr char kChromeUISumoOnboardingURL[] =
+    "chrome://sumo-onboarding/";
 inline constexpr char kChromeUIAboutURL[] = "chrome://about/";
 inline constexpr char kChromeUIAccessCodeCastHost[] = "access-code-cast";
 inline constexpr char kChromeUIAccessCodeCastURL[] =
