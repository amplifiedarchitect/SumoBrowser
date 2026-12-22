diff --git a/chrome/browser/sumo/onboarding/sumo_onboarding_prefs.cc b/chrome/browser/sumo/onboarding/sumo_onboarding_prefs.cc
new file mode 100644
index 0000000000000000000000000000000000000000..a65b126d7424360c9c7b57f3184eb1d3c6a23181
--- /dev/null
+++ b/chrome/browser/sumo/onboarding/sumo_onboarding_prefs.cc
@@ -0,0 +1,47 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/onboarding/sumo_onboarding_prefs.h"
+
+#include "chrome/browser/browser_process.h"
+#include "chrome/browser/sumo/core/sumo_prefs.h"
+#include "chrome/browser/profiles/profile.h"
+#include "chrome/common/chrome_constants.h"
+#include "chrome/common/pref_names.h"
+#include "components/prefs/pref_service.h"
+
+namespace sumo::onboarding {
+
+bool ShouldShow(Profile* profile) {
+  if (!profile || !profile->IsRegularProfile() || profile->IsOffTheRecord()) {
+    return false;
+  }
+
+  if (profile->GetBaseName() !=
+      base::FilePath().AppendASCII(chrome::kInitialProfile)) {
+    return false;
+  }
+
+  return !profile->GetPrefs()->GetBoolean(
+      sumo::prefs::kOnboardingCompleted);
+}
+
+void MarkCompleted(Profile* profile) {
+  if (!profile || !profile->IsRegularProfile()) {
+    return;
+  }
+
+  PrefService* prefs = profile->GetPrefs();
+  prefs->SetBoolean(sumo::prefs::kOnboardingCompleted, true);
+  prefs->CommitPendingWrite();
+}
+
+void NeutralizeUpstreamFirstRun() {
+  // Sumo owns first-run policy whether it skips or replaces onboarding.
+  if (PrefService* local_state = g_browser_process->local_state()) {
+    local_state->SetBoolean(::prefs::kFirstRunFinished, true);
+  }
+}
+
+}  // namespace sumo::onboarding
