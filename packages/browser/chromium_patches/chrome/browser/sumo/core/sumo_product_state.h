diff --git a/chrome/browser/sumo/core/sumo_product_state.h b/chrome/browser/sumo/core/sumo_product_state.h
new file mode 100644
index 0000000000000000000000000000000000000000..1240191f5e871226206d101d8bb1226304c07e34
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_product_state.h
@@ -0,0 +1,20 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_CORE_SUMO_PRODUCT_STATE_H_
+#define CHROME_BROWSER_SUMO_CORE_SUMO_PRODUCT_STATE_H_
+
+#include "base/files/file_path.h"
+#include "chrome/browser/sumo/core/sumo_product.h"
+
+namespace sumo {
+
+// Resolves the durable state root shared by Chromium and the selected
+// product's sidecars. Product-specific environment overrides let development
+// launchers keep every process on the same non-production installation.
+base::FilePath GetProductStateDirectory(Product product);
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CORE_SUMO_PRODUCT_STATE_H_
