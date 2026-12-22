diff --git a/chrome/browser/ui/browser_commands.cc b/chrome/browser/ui/browser_commands.cc
index 9d29638d02116480699362140d96b3a911f6401a..68d53da4555d9c17992da0d1e3d02e9dee0511cd 100644
--- a/chrome/browser/ui/browser_commands.cc
+++ b/chrome/browser/ui/browser_commands.cc
@@ -4,6 +4,8 @@
 
 #include "chrome/browser/ui/browser_commands.h"
 
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
+
 #include <algorithm>
 #include <memory>
 #include <numeric>
@@ -144,6 +146,7 @@
 #include "chrome/browser/web_applications/web_app_helpers.h"
 #include "chrome/browser/web_applications/web_app_provider.h"
 #include "chrome/browser/web_applications/web_app_registrar.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
 #include "chrome/common/chrome_features.h"
 #include "chrome/common/content_restriction.h"
 #include "chrome/common/pref_names.h"
@@ -967,6 +970,13 @@ int GetContentRestrictions(const BrowserWindowInterface* browser) {
 void NewEmptyWindow(Profile* profile,
                     bool should_trigger_session_restore,
                     base::TimeTicks trigger_time) {
+  // Sumo: a new window from a Tor window is a Tor window
+  // (chrome/browser/sumo_tor/sumo_tor_profile.h).
+  if (sumo_tor::IsTorProfile(profile)) {
+    OpenEmptyWindow(profile, /*should_trigger_session_restore=*/false,
+                    trigger_time);
+    return;
+  }
   bool off_the_record = profile->IsOffTheRecord();
   if (off_the_record) {
     if (IncognitoModePrefs::GetAvailability(profile) ==
@@ -3020,7 +3030,20 @@ bool IsDebuggerAttachedToCurrentTab(BrowserWindowInterface* browser) {
 void CopyURL(BrowserWindowInterface* browser,
              content::WebContents* web_contents) {
   ui::ScopedClipboardWriter scw(ui::ClipboardBuffer::kCopyPaste);
-  scw.WriteText(base::UTF8ToUTF16(web_contents->GetVisibleURL().spec()));
+  GURL url = web_contents->GetVisibleURL();
+
+  // Transform Sumo extension URLs to virtual URLs for copying
+  if (url.SchemeIs(extensions::kExtensionScheme)) {
+    std::string virtual_url = sumo::GetSumoVirtualURL(
+        url.host(), url.path(), url.ref());
+    if (!virtual_url.empty()) {
+      scw.WriteText(base::UTF8ToUTF16(virtual_url));
+    } else {
+      scw.WriteText(base::UTF8ToUTF16(url.spec()));
+    }
+  } else {
+    scw.WriteText(base::UTF8ToUTF16(url.spec()));
+  }
 
 #if !BUILDFLAG(IS_ANDROID)
   if (browser) {
