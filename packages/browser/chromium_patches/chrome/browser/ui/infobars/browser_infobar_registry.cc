diff --git a/chrome/browser/ui/infobars/browser_infobar_registry.cc b/chrome/browser/ui/infobars/browser_infobar_registry.cc
index 10c22847380e110c4f18d1c09d6ea85212cd432f..7e0208ad6f6a896c4b21444bff4ce9b91fd9f6ad 100644
--- a/chrome/browser/ui/infobars/browser_infobar_registry.cc
+++ b/chrome/browser/ui/infobars/browser_infobar_registry.cc
@@ -58,12 +58,12 @@
 
 #if BUILDFLAG(IS_WIN) || BUILDFLAG(IS_MAC) || BUILDFLAG(IS_LINUX)
 #include "chrome/browser/ui/views/session_restore_infobar/session_restore_infobar_manager.h"
+#include "chrome/grit/theme_resources.h"
 #endif
 
 #if BUILDFLAG(IS_MAC)
 #include "chrome/browser/updater/updater.h"
 #include "chrome/common/pref_names.h"
-#include "chrome/grit/theme_resources.h"
 #endif
 
 namespace infobars {
@@ -429,10 +429,9 @@ void RegisterInfoBars() {
             .SetLinkNavigationUrl(GURL("chrome://settings/onStartup"))
             .SetShouldShowLinkBeforeButton(true)
             .SetLinkSpacingWhenPositionedBeforeButton(4)
-            .SetIcon(vector_icons::kProductRefreshIcon)
-            .SetDarkModeIcon(features::IsRoundedIconsEnabled()
-                                 ? omnibox::kChromeProductIcon
-                                 : omnibox::kProductChromeRefreshOldIcon)
+            // This path bypasses SessionRestoreInfoBarDelegate, so select
+            // the same Sumo bitmap explicitly for both color modes.
+            .SetIconId(IDR_PRODUCT_LOGO_16)
             .SetScope(InfoBarScope::kGlobal)
             .SetExpireOnNavigation(false)
             .SetIsPromotional(true)
