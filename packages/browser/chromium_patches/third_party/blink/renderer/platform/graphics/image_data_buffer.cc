diff --git a/third_party/blink/renderer/platform/graphics/image_data_buffer.cc b/third_party/blink/renderer/platform/graphics/image_data_buffer.cc
index 059250a8d9128a11a27d470db5dca7eade48b40c..cab391d86552a4f9802379e7298f80ed068c6204 100644
--- a/third_party/blink/renderer/platform/graphics/image_data_buffer.cc
+++ b/third_party/blink/renderer/platform/graphics/image_data_buffer.cc
@@ -145,6 +145,21 @@ base::span<const uint8_t> ImageDataBuffer::PixelData() const {
   return gfx::SkPixmapToSpan(pixmap_);
 }
 
+void ImageDataBuffer::SumoPerturbPixels(
+    base::FunctionRef<void(base::span<uint8_t>)> perturb) {
+  if (!is_valid_ || pixmap_.info().bytesPerPixel() != 4) {
+    return;
+  }
+  const SkImageInfo info = pixmap_.info();
+  const size_t row_bytes = pixmap_.rowBytes();
+  sk_sp<SkData> data =
+      SkData::MakeWithCopy(pixmap_.addr(), pixmap_.computeByteSize());
+  SkPixmap copy(info, data->writable_data(), row_bytes);
+  perturb(gfx::SkPixmapToWritableSpan(copy));
+  pixmap_ = copy;
+  retained_image_ = SkImages::RasterFromData(info, std::move(data), row_bytes);
+}
+
 bool ImageDataBuffer::EncodeImage(const ImageEncodingMimeType mime_type,
                                   const double& quality,
                                   Vector<unsigned char>* encoded_image) const {
