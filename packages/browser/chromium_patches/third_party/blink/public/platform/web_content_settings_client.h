diff --git a/third_party/blink/public/platform/web_content_settings_client.h b/third_party/blink/public/platform/web_content_settings_client.h
index 36410ff29d9c82e59f93fbb82968064bd330dfde..2f748bf4d292caab7c81f5f1be1df6621279cfb3 100644
--- a/third_party/blink/public/platform/web_content_settings_client.h
+++ b/third_party/blink/public/platform/web_content_settings_client.h
@@ -9,6 +9,7 @@
 #include <utility>
 
 #include "base/functional/callback.h"
+#include "base/token.h"
 
 namespace blink {
 
@@ -69,6 +70,11 @@ class WebContentSettingsClient {
   // frame.
   virtual bool ShouldAutoupgradeMixedContent() { return true; }
 
+  // Sumo Shields: the fingerprinting-protection seed for the top-level site of
+  // this frame (or of the worker's creating frame), new each browser session.
+  // Zero means the protection is off there.
+  virtual base::Token SumoFarblingToken() { return base::Token(); }
+
   virtual ~WebContentSettingsClient() = default;
 };
 
