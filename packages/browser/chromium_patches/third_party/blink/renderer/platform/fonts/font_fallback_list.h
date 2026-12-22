diff --git a/third_party/blink/renderer/platform/fonts/font_fallback_list.h b/third_party/blink/renderer/platform/fonts/font_fallback_list.h
index f08f6af8bfa31df38fbb58d8587931c2483f68e7..d6348214e2429d0f0f7b738b237318c3c7505995 100644
--- a/third_party/blink/renderer/platform/fonts/font_fallback_list.h
+++ b/third_party/blink/renderer/platform/fonts/font_fallback_list.h
@@ -33,10 +33,20 @@
 
 namespace blink {
 
+class ExecutionContext;
 class Font;
 class FontDescription;
 class FontFallbackMap;
 
+// Sumo Shields: whether a page may use an installed font by its name
+// (fingerprinting protection, core/sumo/sumo_farbling.h, which sets it).
+using SumoAllowFontFamilyCallback = bool (*)(const ExecutionContext*,
+                                             const AtomicString&);
+PLATFORM_EXPORT void SetSumoAllowFontFamilyCallback(
+    SumoAllowFontFamilyCallback callback);
+PLATFORM_EXPORT bool SumoAllowFontFamily(const ExecutionContext* context,
+                                         const AtomicString& family_name);
+
 const int kCAllFamiliesScanned = -1;
 
 // FontFallbackList caches FontData from FontSelector and FontCache. If font
