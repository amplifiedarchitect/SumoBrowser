diff --git a/third_party/blink/renderer/core/events/pointer_event.h b/third_party/blink/renderer/core/events/pointer_event.h
index 297a0540f3f5d03414e580d90f7d2e58cec83596..0b5f0e51951263d20034798c2768c9a968e6040d 100644
--- a/third_party/blink/renderer/core/events/pointer_event.h
+++ b/third_party/blink/renderer/core/events/pointer_event.h
@@ -62,12 +62,12 @@ class CORE_EXPORT PointerEvent : public MouseEvent {
   double screenX() const override {
     if (ShouldHaveIntegerCoordinates())
       return MouseEvent::screenX();
-    return screen_x_;
+    return SumoScreenCoordinate(screen_x_, /*x=*/true);
   }
   double screenY() const override {
     if (ShouldHaveIntegerCoordinates())
       return MouseEvent::screenY();
-    return screen_y_;
+    return SumoScreenCoordinate(screen_y_, /*x=*/false);
   }
   double clientX() const override {
     if (ShouldHaveIntegerCoordinates())
