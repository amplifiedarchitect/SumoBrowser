diff --git a/chrome/browser/sumo/core/sumo_product_state.h b/chrome/browser/sumo/core/sumo_product_state.h
new file mode 100644
index 0000000000000000000000000000000000000000..9678321f955a1cf21771f6f1d21a7cdeddec9933
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_product_state.h
@@ -0,0 +1,22 @@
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
+// launchers keep every process on the same non-production installation. A data
+// folder given with --user-data-dir has a state root of its own, inside it.
+// May look at the disk to tell whether that folder is the usual one.
+base::FilePath GetProductStateDirectory(Product product);
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CORE_SUMO_PRODUCT_STATE_H_
