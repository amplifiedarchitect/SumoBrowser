diff --git a/third_party/blink/renderer/core/html/canvas/canvas_async_blob_creator.cc b/third_party/blink/renderer/core/html/canvas/canvas_async_blob_creator.cc
index a457013e7a407c13c0d7e0cd0c4faf8e67bb1641..992ff29f650c529ccb45721c4032da857ceb66d6 100644
--- a/third_party/blink/renderer/core/html/canvas/canvas_async_blob_creator.cc
+++ b/third_party/blink/renderer/core/html/canvas/canvas_async_blob_creator.cc
@@ -30,6 +30,8 @@
 #include "third_party/blink/renderer/platform/wtf/functional.h"
 #include "third_party/blink/renderer/platform/wtf/text/base64.h"
 #include "third_party/blink/renderer/platform/wtf/text/strcat.h"
+#include "ui/gfx/skia_span_util.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "third_party/skia/include/core/SkBitmap.h"
 #include "third_party/skia/include/core/SkImage.h"
 #include "third_party/skia/include/core/SkSurface.h"
@@ -187,6 +189,21 @@ CanvasAsyncBlobCreator::CanvasAsyncBlobCreator(
                            std::min(info.height(), max_dimension));
         src_data_.reset(info, src_data_.addr(), src_data_.rowBytes());
       }
+
+      // Sumo Shields: fingerprinting protection, on a copy of the pixels
+      // (they may be the canvas's own).
+      if (src_data_.info().bytesPerPixel() == 4 &&
+          sumo_farbling::IsOn(context)) {
+        SkBitmap copy;
+        if (copy.tryAllocPixels(src_data_.info()) &&
+            src_data_.readPixels(copy.pixmap())) {
+          sumo_farbling::PerturbPixels(
+              context, gfx::SkPixmapToWritableSpan(copy.pixmap()));
+          copy.setImmutable();
+          skia_image_ = copy.asImage();
+          skia_image_->peekPixels(&src_data_);
+        }
+      }
     }
   }
 
