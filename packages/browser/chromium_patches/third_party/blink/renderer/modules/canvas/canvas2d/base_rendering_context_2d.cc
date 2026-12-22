diff --git a/third_party/blink/renderer/modules/canvas/canvas2d/base_rendering_context_2d.cc b/third_party/blink/renderer/modules/canvas/canvas2d/base_rendering_context_2d.cc
index 545555d144b02a2e98d7f2ea0172bbdcea17f09f..251c78c04eef35a1ee63688c9310f00d68d5b38a 100644
--- a/third_party/blink/renderer/modules/canvas/canvas2d/base_rendering_context_2d.cc
+++ b/third_party/blink/renderer/modules/canvas/canvas2d/base_rendering_context_2d.cc
@@ -157,6 +157,8 @@
 #include "ui/gfx/geometry/skia_conversions.h"
 #include "ui/gfx/geometry/transform.h"
 #include "ui/gfx/geometry/vector2d_f.h"
+#include "ui/gfx/skia_span_util.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 
 // Including "base/time/time.h" triggers a bug in IWYU.
 // https://github.com/include-what-you-use/include-what-you-use/issues/1122
@@ -1688,6 +1690,14 @@ ImageData* BaseRenderingContext2D::getImageDataInternal(
     }
   }
 
+  // Sumo Shields: fingerprinting protection (the ImageData is the page's own
+  // copy). Only 8-bit RGBA; float storage formats are left as they are.
+  if (SkPixmap pixmap = image_data->GetSkPixmap();
+      pixmap.info().bytesPerPixel() == 4) {
+    sumo_farbling::PerturbPixels(GetTopExecutionContext(),
+                                 gfx::SkPixmapToWritableSpan(pixmap));
+  }
+
   return image_data;
 }
 
