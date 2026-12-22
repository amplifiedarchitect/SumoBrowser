diff --git a/chrome/browser/ui/webui/ntp/ntp_resource_cache.cc b/chrome/browser/ui/webui/ntp/ntp_resource_cache.cc
index 68fdf7e4f8659b8014ff1b7d24e167c95fe6a870..543398eaf222f0b4195122f9928bb8ee9ad119b4 100644
--- a/chrome/browser/ui/webui/ntp/ntp_resource_cache.cc
+++ b/chrome/browser/ui/webui/ntp/ntp_resource_cache.cc
@@ -22,6 +22,8 @@
 #include "chrome/browser/browser_process_platform_part.h"
 #include "chrome/browser/enterprise/isolated_mode/isolated_mode_settings_service_factory.h"
 #include "chrome/browser/profiles/profile.h"
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
+#include "chrome/browser/sumo_tor/sumo_tor_new_tab_page.h"
 #include "chrome/browser/themes/theme_properties.h"
 #include "chrome/browser/themes/theme_service.h"
 #include "chrome/browser/themes/theme_service_factory.h"
@@ -142,6 +144,9 @@ NTPResourceCache::WindowType NTPResourceCache::GetWindowType(Profile* profile) {
   if (profile->IsGuestSession()) {
     return GUEST;
   }
+  if (sumo_tor::IsTorProfile(profile)) {
+    return TOR;
+  }
   if (profile->IsIncognitoProfile() || profile->IsOffTheRecord()) {
     if (enterprise_isolated_mode::IsolatedModeReplacesIncognito(profile)) {
       return ISOLATED;
@@ -183,6 +188,12 @@ base::RefCountedMemory* NTPResourceCache::GetNewTabHTML(
       }
       return new_tab_isolated_html_.get();
 
+    case TOR:
+      if (!new_tab_tor_html_) {
+        CreateNewTabTorHTML(wc_getter);
+      }
+      return new_tab_tor_html_.get();
+
     case NON_PRIMARY_OTR:
       if (!new_tab_non_primary_otr_html_) {
         new_tab_non_primary_otr_html_ =
@@ -214,7 +225,7 @@ base::RefCountedMemory* NTPResourceCache::GetNewTabCSS(
 
   // Returns the cached CSS if it exists.
   // The cache will be invalidated when the theme of |wc_getter| changes.
-  if (win_type == INCOGNITO) {
+  if (win_type == INCOGNITO || win_type == TOR) {
     if (!new_tab_incognito_css_) {
       CreateNewTabIncognitoCSS(wc_getter);
     }
@@ -305,6 +316,13 @@ void NTPResourceCache::CreateNewTabIncognitoHTML(
       ReplaceTemplateExpressions(*incognito_tab_html, replacements));
 }
 
+void NTPResourceCache::CreateNewTabTorHTML(
+    const content::WebContents::Getter& wc_getter) {
+  // Sumo: a Tor window's own new tab page (sumo_tor_new_tab_page.cc).
+  new_tab_tor_html_ =
+      base::MakeRefCounted<base::RefCountedString>(sumo_tor::TorNewTabHtml());
+}
+
 void NTPResourceCache::CreateNewTabIsolatedHTML(
     const content::WebContents::Getter& wc_getter) {
   ui::TemplateReplacements replacements;
