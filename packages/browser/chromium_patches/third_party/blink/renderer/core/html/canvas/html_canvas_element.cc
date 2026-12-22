diff --git a/third_party/blink/renderer/core/html/canvas/html_canvas_element.cc b/third_party/blink/renderer/core/html/canvas/html_canvas_element.cc
index 1229944cd06dfaeffe411459ff8bdbd872fc23b7..12c2f4569678202e136fe4c702a53fca672bcf12 100644
--- a/third_party/blink/renderer/core/html/canvas/html_canvas_element.cc
+++ b/third_party/blink/renderer/core/html/canvas/html_canvas_element.cc
@@ -141,6 +141,7 @@
 #include "ui/gfx/geometry/rect_f.h"
 #include "ui/gfx/geometry/size_conversions.h"
 #include "ui/gfx/geometry/skia_conversions.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "v8/include/v8.h"
 
 namespace blink {
@@ -1480,6 +1481,14 @@ String HTMLCanvasElement::ToDataURLInternal(
     if (!data_buffer)
       return String("data:,");
 
+    // Sumo Shields: fingerprinting protection, on the encoder's own copy.
+    if (ExecutionContext* context = GetExecutionContext();
+        sumo_farbling::IsOn(context)) {
+      data_buffer->SumoPerturbPixels([context](base::span<uint8_t> pixels) {
+        sumo_farbling::PerturbPixels(context, pixels);
+      });
+    }
+
     String data_url = data_buffer->ToDataURL(encoding_mime_type, quality);
     base::TimeDelta elapsed_time = base::TimeTicks::Now() - start_time;
     float sqrt_pixels =
