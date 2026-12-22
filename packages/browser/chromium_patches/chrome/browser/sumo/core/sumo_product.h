diff --git a/chrome/browser/sumo/core/sumo_product.h b/chrome/browser/sumo/core/sumo_product.h
new file mode 100644
index 0000000000000000000000000000000000000000..8463ca7929f01429373afb9ec8c5fc5caab2b1f3
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_product.h
@@ -0,0 +1,22 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_CORE_SUMO_PRODUCT_H_
+#define CHROME_BROWSER_SUMO_CORE_SUMO_PRODUCT_H_
+
+namespace sumo {
+
+// Sumo ships one product. The enum stays so product-keyed code (server
+// descriptors, state directories, metrics) keeps one shape.
+enum class Product {
+  kSumo,
+};
+
+inline Product GetProduct() {
+  return Product::kSumo;
+}
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CORE_SUMO_PRODUCT_H_
