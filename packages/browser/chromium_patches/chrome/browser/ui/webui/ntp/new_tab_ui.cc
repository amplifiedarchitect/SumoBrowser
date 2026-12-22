diff --git a/chrome/browser/ui/webui/ntp/new_tab_ui.cc b/chrome/browser/ui/webui/ntp/new_tab_ui.cc
index 4eb4b4f34b4be05cfe32b9f0f97dd4d0d7c08376..94724ef9d8e47182d6208618a18ded185c4619e4 100644
--- a/chrome/browser/ui/webui/ntp/new_tab_ui.cc
+++ b/chrome/browser/ui/webui/ntp/new_tab_ui.cc
@@ -4,6 +4,9 @@
 
 #include "chrome/browser/ui/webui/ntp/new_tab_ui.h"
 
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
+#include "chrome/browser/sumo_tor/sumo_tor_new_tab_page.h"
+
 #include <memory>
 #include <string>
 #include <utility>
@@ -61,6 +64,8 @@ bool NewTabUIConfig::IsWebUIEnabled(content::BrowserContext* browser_context) {
       [[fallthrough]];
     case NTPResourceCache::ISOLATED:
       [[fallthrough]];
+    case NTPResourceCache::TOR:
+      [[fallthrough]];
     case NTPResourceCache::NON_PRIMARY_OTR:
       return true;
   }
@@ -97,11 +102,19 @@ NewTabUI::NewTabUI(content::WebUI* web_ui) : content::WebUIController(web_ui) {
   } else if (profile->IsIncognitoProfile()) {
     title_resource_id = IDS_NEW_INCOGNITO_TAB_TITLE;
   }
-  web_ui->OverrideTitle(l10n_util::GetStringUTF16(title_resource_id));
+  // Sumo: a Tor window's new tab is "New Tor tab".
+  web_ui->OverrideTitle(sumo_tor::IsTorProfile(profile)
+                            ? std::u16string(u"New Tor tab")
+                            : l10n_util::GetStringUTF16(title_resource_id));
 
   if (!profile->IsGuestSession()) {
     web_ui->AddMessageHandler(std::make_unique<ThemeHandler>());
   }
+  // Sumo: a Tor window's new tab page shows Tor's connection state.
+  if (sumo_tor::IsTorProfile(profile)) {
+    web_ui->AddMessageHandler(
+        std::make_unique<sumo_tor::SumoTorNewTabHandler>());
+  }
 
   // content::URLDataSource assumes the ownership of the html source.
   content::URLDataSource::Add(profile, std::make_unique<NewTabHTMLSource>(
