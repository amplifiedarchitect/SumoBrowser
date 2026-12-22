diff --git a/chrome/browser/prefs/chrome_command_line_pref_store.cc b/chrome/browser/prefs/chrome_command_line_pref_store.cc
index bfd643e22809b55f0c157a8d133cda87f6783e50..dbc4d8c7cb6be6f597df4350ab099d80f67180af 100644
--- a/chrome/browser/prefs/chrome_command_line_pref_store.cc
+++ b/chrome/browser/prefs/chrome_command_line_pref_store.cc
@@ -18,6 +18,7 @@
 #include "base/strings/string_split.h"
 #include "base/values.h"
 #include "build/build_config.h"
+#include "chrome/browser/sumo/customization/command_line_prefs.h"
 #include "chrome/common/chrome_switches.h"
 #include "chrome/common/pref_names.h"
 #include "components/browser_sync/browser_sync_switches.h"
@@ -109,6 +110,8 @@ const CommandLinePrefStore::SwitchToPreferenceMapEntry
 ChromeCommandLinePrefStore::ChromeCommandLinePrefStore(
     const base::CommandLine* command_line)
     : CommandLinePrefStore(command_line) {
+  // Sumo switches that force prefs, e.g. --disable-sumo-features.
+  sumo::ApplyCommandLinePrefs(*command_line, *this);
   ApplySimpleSwitches();
   ApplyProxyMode();
   ValidateProxySwitches();
