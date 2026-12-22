diff --git a/third_party/blink/renderer/core/events/mouse_event.cc b/third_party/blink/renderer/core/events/mouse_event.cc
index 7f9b51bb4d34ef6a16f5ee77954057e4d958d269..10e2441ee2ecebf0aee67b79a14de6c09309d635 100644
--- a/third_party/blink/renderer/core/events/mouse_event.cc
+++ b/third_party/blink/renderer/core/events/mouse_event.cc
@@ -43,6 +43,7 @@
 #include "third_party/blink/renderer/core/page/pointer_lock_controller.h"
 #include "third_party/blink/renderer/core/paint/paint_layer.h"
 #include "third_party/blink/renderer/core/paint/paint_layer_scrollable_area.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "third_party/blink/renderer/core/svg/svg_element.h"
 #include "third_party/blink/renderer/platform/bindings/dom_wrapper_world.h"
 #include "third_party/blink/renderer/platform/bindings/script_state.h"
@@ -566,6 +567,19 @@ int MouseEvent::layerY() {
   return ClampTo<int>(std::floor(layer_location_.y()));
 }
 
+double MouseEvent::SumoScreenCoordinate(double real, bool x) const {
+  const auto* window = DynamicTo<LocalDOMWindow>(view());
+  if (!window || !sumo_farbling::IsOn(window)) {
+    return real;
+  }
+  const double client = x ? client_x_ : client_y_;
+  return client + sumo_farbling::FarbleInteger(
+                      window,
+                      x ? sumo_farbling::Key::kScreenX
+                        : sumo_farbling::Key::kScreenY,
+                      0, 0, 8);
+}
+
 double MouseEvent::offsetX() const {
   if (!HasPosition())
     return 0;
