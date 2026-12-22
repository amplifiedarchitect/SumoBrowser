diff --git a/third_party/blink/renderer/core/frame/local_dom_window.cc b/third_party/blink/renderer/core/frame/local_dom_window.cc
index ae1e6f8c4eb76fa5963fb5e81208ace677e23dfc..0c9845f66bcdf61c6cd9baef08e738693497f331 100644
--- a/third_party/blink/renderer/core/frame/local_dom_window.cc
+++ b/third_party/blink/renderer/core/frame/local_dom_window.cc
@@ -145,6 +145,7 @@
 #include "third_party/blink/renderer/core/trustedtypes/trusted_type_policy_factory.h"
 #include "third_party/blink/renderer/core/trustedtypes/trusted_types_util.h"
 #include "third_party/blink/renderer/core/view_transition/view_transition_supplement.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "third_party/blink/renderer/platform/bindings/dom_wrapper_world.h"
 #include "third_party/blink/renderer/platform/bindings/exception_messages.h"
 #include "third_party/blink/renderer/platform/bindings/script_state.h"
@@ -1689,6 +1690,11 @@ int LocalDOMWindow::outerHeight() const {
   if (!GetFrame()) {
     return 0;
   }
+  // Sumo Shields: fingerprinting protection: the page's size, not the
+  // browser window's.
+  if (sumo_farbling::IsOn(this)) {
+    return sumo_farbling::ScreenHeight(this);
+  }
 
   LocalFrame* frame = GetFrame();
 
@@ -1721,6 +1727,11 @@ int LocalDOMWindow::outerWidth() const {
   if (!GetFrame()) {
     return 0;
   }
+  // Sumo Shields: fingerprinting protection: the page's size, not the
+  // browser window's.
+  if (sumo_farbling::IsOn(this)) {
+    return sumo_farbling::ScreenWidth(this);
+  }
 
   LocalFrame* frame = GetFrame();
 
@@ -1805,6 +1816,11 @@ int LocalDOMWindow::screenX() const {
   if (!frame) {
     return 0;
   }
+  // Sumo Shields: fingerprinting protection: near the screen's corner.
+  if (sumo_farbling::IsOn(this)) {
+    return sumo_farbling::FarbleInteger(this, sumo_farbling::Key::kScreenX, 0, 0,
+                                        8);
+  }
 
   Page* page = frame->GetPage();
   if (!page) {
@@ -1830,6 +1846,11 @@ int LocalDOMWindow::screenY() const {
   if (!frame) {
     return 0;
   }
+  // Sumo Shields: fingerprinting protection: near the screen's corner.
+  if (sumo_farbling::IsOn(this)) {
+    return sumo_farbling::FarbleInteger(this, sumo_farbling::Key::kScreenY, 0, 0,
+                                        8);
+  }
 
   Page* page = frame->GetPage();
   if (!page) {
