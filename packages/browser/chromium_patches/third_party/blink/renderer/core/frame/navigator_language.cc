diff --git a/third_party/blink/renderer/core/frame/navigator_language.cc b/third_party/blink/renderer/core/frame/navigator_language.cc
index a333624eaee89ea77da398bb4ef27059a05df9f0..1cf92534332d2f77b46a0902dbb4833cd8c86ef9 100644
--- a/third_party/blink/renderer/core/frame/navigator_language.cc
+++ b/third_party/blink/renderer/core/frame/navigator_language.cc
@@ -5,6 +5,7 @@
 #include "third_party/blink/renderer/core/frame/navigator_language.h"
 
 #include "third_party/blink/renderer/core/probe/core_probes.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "third_party/blink/renderer/platform/language.h"
 #include "third_party/blink/renderer/platform/wtf/text/string_builder.h"
 
@@ -77,6 +78,8 @@ void NavigatorLanguage::EnsureUpdatedLanguage() {
 
   if (languages_dirty_) {
     languages_ = ParseAndSanitize(GetAcceptLanguages());
+    // Sumo Shields: fingerprinting protection: only the first language.
+    sumo_farbling::ReduceLanguages(execution_context_, languages_);
     languages_dirty_ = false;
   }
 }
