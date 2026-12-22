diff --git a/chrome/browser/sumo/core/sumo_action_utils.h b/chrome/browser/sumo/core/sumo_action_utils.h
new file mode 100644
index 0000000000000000000000000000000000000000..98a8118d585e0f2da855de01a846c1b99dd46d04
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_action_utils.h
@@ -0,0 +1,41 @@
+// Copyright 2025 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_CORE_SUMO_ACTION_UTILS_H_
+#define CHROME_BROWSER_SUMO_CORE_SUMO_ACTION_UTILS_H_
+
+#include <string>
+#include <string_view>
+
+#include "base/containers/fixed_flat_set.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "chrome/browser/ui/actions/chrome_action_id.h"
+#include "chrome/browser/ui/side_panel/side_panel_entry_key.h"
+#include "chrome/browser/ui/ui_features.h"
+#include "chrome/common/chrome_features.h"
+#include "ui/actions/actions.h"
+
+namespace sumo {
+
+constexpr auto kSumoNativeActionIds =
+    base::MakeFixedFlatSet<actions::ActionId>({
+        kActionSidePanelShowThirdPartyLlm,
+    });
+
+inline bool IsSumoAction(actions::ActionId id) {
+  return id == kActionSumoAgent || kSumoNativeActionIds.contains(id);
+}
+
+inline const base::Feature* GetFeatureForSumoAction(actions::ActionId id) {
+  switch (id) {
+    case kActionSidePanelShowThirdPartyLlm:
+      return &features::kThirdPartyLlmPanel;
+    default:
+      return nullptr;
+  }
+}
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CORE_SUMO_ACTION_UTILS_H_
