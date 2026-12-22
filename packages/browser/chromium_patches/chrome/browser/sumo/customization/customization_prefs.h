diff --git a/chrome/browser/sumo/customization/customization_prefs.h b/chrome/browser/sumo/customization/customization_prefs.h
new file mode 100644
index 0000000000000000000000000000000000000000..4ec0bc2f7f09651e946e6104d2a38f5671eeb3c1
--- /dev/null
+++ b/chrome/browser/sumo/customization/customization_prefs.h
@@ -0,0 +1,20 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_CUSTOMIZATION_CUSTOMIZATION_PREFS_H_
+#define CHROME_BROWSER_SUMO_CUSTOMIZATION_CUSTOMIZATION_PREFS_H_
+
+namespace user_prefs {
+class PrefRegistrySyncable;
+}  // namespace user_prefs
+
+namespace sumo {
+
+// Registers the profile prefs in customization_pref_names.h.
+void RegisterCustomizationProfilePrefs(
+    user_prefs::PrefRegistrySyncable* registry);
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CUSTOMIZATION_CUSTOMIZATION_PREFS_H_
