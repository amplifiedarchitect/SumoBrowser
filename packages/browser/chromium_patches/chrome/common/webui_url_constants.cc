diff --git a/chrome/common/webui_url_constants.cc b/chrome/common/webui_url_constants.cc
index 9a196abd0adea59380ea0ef52146a146410fc829..123dd05b04fe12b7854de2dc81f63a0d661319f9 100644
--- a/chrome/common/webui_url_constants.cc
+++ b/chrome/common/webui_url_constants.cc
@@ -90,6 +90,7 @@ base::span<const base::cstring_view> ChromeURLHosts() {
 #endif
       kChromeUIAutofillInternalsHost,
       kChromeUIBluetoothInternalsHost,
+      kChromeUISumoOnboardingHost,
       kChromeUIChromeURLsHost,
       kChromeUIComponentsHost,
       commerce::kChromeUICommerceInternalsHost,
