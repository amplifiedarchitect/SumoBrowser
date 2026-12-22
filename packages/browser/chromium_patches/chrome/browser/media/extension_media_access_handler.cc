diff --git a/chrome/browser/media/extension_media_access_handler.cc b/chrome/browser/media/extension_media_access_handler.cc
index 506f1f02c2b4cfa82d0619e3502f00bd8caafafa..f69f0b03cc3cadf156f8d1bd604303a04120867f 100644
--- a/chrome/browser/media/extension_media_access_handler.cc
+++ b/chrome/browser/media/extension_media_access_handler.cc
@@ -6,6 +6,7 @@
 
 #include <utility>
 
+#include "chrome/browser/sumo/core/sumo_constants.h"
 #include "chrome/browser/media/webrtc/media_stream_device_permissions.h"
 #include "chrome/browser/profiles/profile.h"
 #include "chrome/common/extensions/extension_constants.h"
@@ -30,6 +31,7 @@ namespace {
 // 7. M17n/T13n/CJK input method component extension.
 // 8. Accessibility Common extension (used for Dictation)
 // 9. Dictation Connector component extension.
+// 10. Sumo extensions (AI Side Panel and Bug Reporter)
 // Once http://crbug.com/40333126 is fixed, remove this allowlist.
 // Note that if an extension is included here, then the permission request is
 // evaluated based on whether the extension has audioCapture or videoCapture
@@ -53,7 +55,8 @@ bool IsMediaRequestHandledByManifestForExtension(
          extension->id() == "jkghodnilhceideoidjikpgommlajknk" ||
          extension->id() == "gjaehgfemfahhmlgpdfknkhdnemmolop" ||
          extension->id() == "egfdjlfmgnehecnclamagfafdccgfndp" ||
-         extension->id() == extension_misc::kDictationConnectorExtensionId;
+         extension->id() == extension_misc::kDictationConnectorExtensionId ||
+         sumo::IsAgentExtension(extension->id());
 }
 
 }  // namespace
@@ -106,6 +109,11 @@ void ExtensionMediaAccessHandler::HandleRequest(
       GetDevicePolicy(profile, extension->url(), prefs::kVideoCaptureAllowed,
                       prefs::kVideoCaptureAllowedUrls) != ALWAYS_DENY;
 
+  if (sumo::IsAgentExtension(extension->id())) {
+    audio_allowed = request.audio_type ==
+                    blink::mojom::MediaStreamType::DEVICE_AUDIO_CAPTURE;
+  }
+
   CheckDevicesAndRunCallback(web_contents, request, std::move(callback),
                              audio_allowed, video_allowed);
 }
