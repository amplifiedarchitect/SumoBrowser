diff --git a/third_party/blink/renderer/core/css/media_values.cc b/third_party/blink/renderer/core/css/media_values.cc
index 8d4c98859d3f37b04cb1dd1cd911368b359704df..bb2268d7a472fc3c179519cf2ce757b1b0655814 100644
--- a/third_party/blink/renderer/core/css/media_values.cc
+++ b/third_party/blink/renderer/core/css/media_values.cc
@@ -16,6 +16,7 @@
 #include "third_party/blink/renderer/core/dom/document.h"
 #include "third_party/blink/renderer/core/dom/element.h"
 #include "third_party/blink/renderer/core/execution_context/execution_context.h"
+#include "third_party/blink/renderer/core/frame/local_dom_window.h"
 #include "third_party/blink/renderer/core/frame/local_frame.h"
 #include "third_party/blink/renderer/core/frame/local_frame_view.h"
 #include "third_party/blink/renderer/core/frame/settings.h"
@@ -25,6 +26,7 @@
 #include "third_party/blink/renderer/core/page/chrome_client.h"
 #include "third_party/blink/renderer/core/page/page.h"
 #include "third_party/blink/renderer/core/preferences/preference_overrides.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "third_party/blink/renderer/platform/graphics/color_space_gamut.h"
 #include "third_party/blink/renderer/platform/network/network_state_notifier.h"
 #include "third_party/blink/renderer/platform/widget/frame_widget.h"
@@ -164,6 +166,23 @@ double MediaValues::CalculateDynamicViewportHeight(LocalFrame* frame) {
 
 int MediaValues::CalculateDeviceWidth(LocalFrame* frame) {
   DCHECK(frame && frame->View() && frame->GetSettings() && frame->GetPage());
+  // Sumo Shields: fingerprinting protection: as window.screen reports it,
+  // from the top viewport without a layout update (style is being computed).
+  if (LocalDOMWindow* window = frame->DomWindow();
+      sumo_farbling::IsOn(window)) {
+    int viewport;
+    if (auto* top = DynamicTo<LocalFrame>(frame->Top())) {
+      viewport = static_cast<int>(CalculateViewportWidth(top));
+    } else if (const gfx::Size outermost = frame->GetOutermostMainFrameSize();
+               !outermost.IsEmpty()) {
+      viewport = AdjustForAbsoluteZoom::AdjustInt(outermost.width(),
+                                                  frame->LayoutZoomFactor());
+    } else {
+      viewport = static_cast<int>(CalculateViewportWidth(frame));
+    }
+    return sumo_farbling::FarbleInteger(
+        window, sumo_farbling::Key::kOuterWidth, viewport, 0, 8);
+  }
   const display::ScreenInfo& screen_info =
       frame->GetPage()->GetChromeClient().GetScreenInfo(*frame);
   int device_width = screen_info.rect.width();
@@ -176,6 +195,23 @@ int MediaValues::CalculateDeviceWidth(LocalFrame* frame) {
 
 int MediaValues::CalculateDeviceHeight(LocalFrame* frame) {
   DCHECK(frame && frame->View() && frame->GetSettings() && frame->GetPage());
+  // Sumo Shields: fingerprinting protection: as window.screen reports it,
+  // from the top viewport without a layout update (style is being computed).
+  if (LocalDOMWindow* window = frame->DomWindow();
+      sumo_farbling::IsOn(window)) {
+    int viewport;
+    if (auto* top = DynamicTo<LocalFrame>(frame->Top())) {
+      viewport = static_cast<int>(CalculateViewportHeight(top));
+    } else if (const gfx::Size outermost = frame->GetOutermostMainFrameSize();
+               !outermost.IsEmpty()) {
+      viewport = AdjustForAbsoluteZoom::AdjustInt(outermost.height(),
+                                                  frame->LayoutZoomFactor());
+    } else {
+      viewport = static_cast<int>(CalculateViewportHeight(frame));
+    }
+    return sumo_farbling::FarbleInteger(
+        window, sumo_farbling::Key::kOuterHeight, viewport, 0, 8);
+  }
   const display::ScreenInfo& screen_info =
       frame->GetPage()->GetChromeClient().GetScreenInfo(*frame);
   int device_height = screen_info.rect.height();
