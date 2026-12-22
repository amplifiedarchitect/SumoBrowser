diff --git a/chrome/browser/sumo/onboarding/sumo_onboarding_prefs.h b/chrome/browser/sumo/onboarding/sumo_onboarding_prefs.h
new file mode 100644
index 0000000000000000000000000000000000000000..206d60d2a3692fe39c77d08aa93538af7cc9f0b4
--- /dev/null
+++ b/chrome/browser/sumo/onboarding/sumo_onboarding_prefs.h
@@ -0,0 +1,23 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_ONBOARDING_SUMO_ONBOARDING_PREFS_H_
+#define CHROME_BROWSER_SUMO_ONBOARDING_SUMO_ONBOARDING_PREFS_H_
+
+class Profile;
+
+namespace sumo::onboarding {
+
+// Returns whether onboarding should interrupt startup for `profile`.
+bool ShouldShow(Profile* profile);
+
+// Marks the Sumo onboarding popup complete for `profile`.
+void MarkCompleted(Profile* profile);
+
+// Marks Chromium's DICE first-run finished so Sumo can skip or replace it.
+void NeutralizeUpstreamFirstRun();
+
+}  // namespace sumo::onboarding
+
+#endif  // CHROME_BROWSER_SUMO_ONBOARDING_SUMO_ONBOARDING_PREFS_H_
