diff --git a/third_party/blink/renderer/core/frame/screen.cc b/third_party/blink/renderer/core/frame/screen.cc
index 8bc2c67f4b6e216e58e3333ef534c92c3f3647aa..453bddad419acb6233174e944e6ff378a0b1dc51 100644
--- a/third_party/blink/renderer/core/frame/screen.cc
+++ b/third_party/blink/renderer/core/frame/screen.cc
@@ -37,6 +37,7 @@
 #include "third_party/blink/renderer/core/frame/local_frame.h"
 #include "third_party/blink/renderer/core/frame/settings.h"
 #include "third_party/blink/renderer/core/page/chrome_client.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "ui/display/screen_info.h"
 #include "ui/display/screen_infos.h"
 
@@ -91,12 +92,20 @@ bool Screen::AreWebExposedScreenPropertiesEqual(
 int Screen::height() const {
   if (!DomWindow())
     return 0;
+  // Sumo Shields: fingerprinting protection.
+  if (sumo_farbling::IsOn(DomWindow())) {
+    return sumo_farbling::ScreenHeight(DomWindow());
+  }
   return GetRect(/*available=*/false).height();
 }
 
 int Screen::width() const {
   if (!DomWindow())
     return 0;
+  // Sumo Shields: fingerprinting protection.
+  if (sumo_farbling::IsOn(DomWindow())) {
+    return sumo_farbling::ScreenWidth(DomWindow());
+  }
   return GetRect(/*available=*/false).width();
 }
 
@@ -122,24 +131,40 @@ unsigned Screen::pixelDepth() const {
 int Screen::availLeft() const {
   if (!DomWindow())
     return 0;
+  // Sumo Shields: fingerprinting protection.
+  if (sumo_farbling::IsOn(DomWindow())) {
+    return 0;
+  }
   return GetRect(/*available=*/true).x();
 }
 
 int Screen::availTop() const {
   if (!DomWindow())
     return 0;
+  // Sumo Shields: fingerprinting protection.
+  if (sumo_farbling::IsOn(DomWindow())) {
+    return 0;
+  }
   return GetRect(/*available=*/true).y();
 }
 
 int Screen::availHeight() const {
   if (!DomWindow())
     return 0;
+  // Sumo Shields: fingerprinting protection.
+  if (sumo_farbling::IsOn(DomWindow())) {
+    return sumo_farbling::ScreenHeight(DomWindow());
+  }
   return GetRect(/*available=*/true).height();
 }
 
 int Screen::availWidth() const {
   if (!DomWindow())
     return 0;
+  // Sumo Shields: fingerprinting protection.
+  if (sumo_farbling::IsOn(DomWindow())) {
+    return sumo_farbling::ScreenWidth(DomWindow());
+  }
   return GetRect(/*available=*/true).width();
 }
 
