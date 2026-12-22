diff --git a/chrome/browser/sumo/customization/command_line_prefs.h b/chrome/browser/sumo/customization/command_line_prefs.h
new file mode 100644
index 0000000000000000000000000000000000000000..34c69f8a175982b31649f46e74dd11d79b763d26
--- /dev/null
+++ b/chrome/browser/sumo/customization/command_line_prefs.h
@@ -0,0 +1,40 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_CUSTOMIZATION_COMMAND_LINE_PREFS_H_
+#define CHROME_BROWSER_SUMO_CUSTOMIZATION_COMMAND_LINE_PREFS_H_
+
+class WriteablePrefStore;
+
+namespace base {
+class CommandLine;
+}  // namespace base
+
+namespace sumo {
+
+namespace switches {
+
+// Turns Sumo UI pieces off for one run, e.g.
+// --disable-sumo-features=VerticalTabs,HomeButton. Same list syntax as
+// --disable-features. The names and the prefs each one forces are listed in
+// command_line_prefs.cc; unknown names are logged and skipped.
+inline constexpr char kDisableSumoFeatures[] =
+    "disable-sumo-features";
+
+}  // namespace switches
+
+// Sumo's share of Chromium's command-line pref store: turns Sumo
+// switches into pref values in `store`, which must be that store.
+//
+// Values set there beat the user's saved values, lose to policy and
+// extensions, are never written to disk, and make their prefs read as not
+// user-modifiable, which is what locks the settings and commands bound to
+// them. Chromium builds the store once for local state and once per profile;
+// each PrefService ignores values for prefs it never registered.
+void ApplyCommandLinePrefs(const base::CommandLine& command_line,
+                           WriteablePrefStore& store);
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CUSTOMIZATION_COMMAND_LINE_PREFS_H_
