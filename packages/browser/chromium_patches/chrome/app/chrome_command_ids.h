diff --git a/chrome/app/chrome_command_ids.h b/chrome/app/chrome_command_ids.h
index c0914fd561e7de9bef0771d87d9562128eead200..e7b753ea815d9204a4cc3799c73483999b9cdd34 100644
--- a/chrome/app/chrome_command_ids.h
+++ b/chrome/app/chrome_command_ids.h
@@ -304,6 +304,14 @@
 // Placed in a common file to help insure they never collide.
 #define IDC_HIDE_APP                    44003     // OSX only
 
+// Sumo's own commands: 45000-45999, a range Chromium leaves unused (it adds its
+// ids at the end of its blocks). prep.py refuses a duplicate id.
+#define IDC_SHOW_THIRD_PARTY_LLM_SIDE_PANEL  45000
+#define IDC_CYCLE_THIRD_PARTY_LLM_PROVIDER   45001
+#define IDC_TOGGLE_SUMO_AGENT                45002
+#define IDC_SUMO_NEW_TOR_WINDOW              45003
+#define IDC_SUMO_NEW_TOR_CONNECTION_FOR_SITE 45004
+
 // The range of command ids reserved for context menus added by web content.
 #define IDC_CONTENT_CONTEXT_CUSTOM_FIRST 47000
 
