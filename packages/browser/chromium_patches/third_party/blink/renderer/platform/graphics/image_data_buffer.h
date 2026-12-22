diff --git a/third_party/blink/renderer/platform/graphics/image_data_buffer.h b/third_party/blink/renderer/platform/graphics/image_data_buffer.h
index 8bcc28380bdc0fb0ce27998ce24d39cd90357dec..8ba72d74a0f08dd18c1a0d4914b5ed8878fb189d 100644
--- a/third_party/blink/renderer/platform/graphics/image_data_buffer.h
+++ b/third_party/blink/renderer/platform/graphics/image_data_buffer.h
@@ -31,6 +31,7 @@
 #include <memory>
 
 #include "base/containers/span.h"
+#include "base/functional/function_ref.h"
 #include "base/memory/scoped_refptr.h"
 #include "third_party/blink/renderer/platform/graphics/static_bitmap_image.h"
 #include "third_party/blink/renderer/platform/image-encoders/image_encoder.h"
@@ -62,6 +63,12 @@ class PLATFORM_EXPORT ImageDataBuffer {
 
   base::span<const uint8_t> PixelData() const;
 
+  // Sumo Shields (fingerprinting protection): gives `perturb` the pixels to
+  // change before encoding, on this buffer's own copy (they may be the
+  // canvas's own). Only for 4-byte pixels; otherwise does nothing.
+  void SumoPerturbPixels(
+      base::FunctionRef<void(base::span<uint8_t>)> perturb);
+
  private:
   ImageDataBuffer(const SkPixmap&, const gfx::HDRMetadata&);
   ImageDataBuffer(scoped_refptr<StaticBitmapImage>);
