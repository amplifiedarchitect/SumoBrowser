diff --git a/third_party/blink/renderer/core/events/mouse_event.h b/third_party/blink/renderer/core/events/mouse_event.h
index e28277c3ad7a420ec924ed5a5ef5081956107613..84074f912ec11dba43f368b7a580b6118a641cfe 100644
--- a/third_party/blink/renderer/core/events/mouse_event.h
+++ b/third_party/blink/renderer/core/events/mouse_event.h
@@ -148,8 +148,17 @@ class CORE_EXPORT MouseEvent : public UIEventWithKeyState {
 
   // Note that these values are adjusted to counter the effects of zoom, so that
   // values exposed via DOM APIs are invariant under zooming.
-  virtual double screenX() const { return std::floor(screen_x_); }
-  virtual double screenY() const { return std::floor(screen_y_); }
+  virtual double screenX() const {
+    return std::floor(SumoScreenCoordinate(screen_x_, /*x=*/true));
+  }
+  virtual double screenY() const {
+    return std::floor(SumoScreenCoordinate(screen_y_, /*x=*/false));
+  }
+
+  // Sumo Shields: with fingerprinting protection on, the window sits near the
+  // screen's corner (window.screenX/Y), so a pointer's screen position is its
+  // page position plus that; otherwise `real`.
+  double SumoScreenCoordinate(double real, bool x) const;
 
   virtual double clientX() const { return std::floor(client_x_); }
   virtual double clientY() const { return std::floor(client_y_); }
