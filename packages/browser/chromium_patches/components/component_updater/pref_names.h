diff --git a/components/component_updater/pref_names.h b/components/component_updater/pref_names.h
index 5dd560869c1c76eefa6ab4c2a89594d1fccb5f48..b188fe5d3aac5ae22f3a6827655d9fbe292babff 100644
--- a/components/component_updater/pref_names.h
+++ b/components/component_updater/pref_names.h
@@ -11,6 +11,10 @@ namespace prefs {
 
 extern const char kComponentUpdatesEnabled[];
 
+// Sumo: the "Google component updates" switch (Settings > Advanced). Off by
+// default: while off the component updater never contacts Google.
+extern const char kSumoComponentUpdatesEnabled[];
+
 extern const char kRecoveryComponentVersion[];
 extern const char kRecoveryComponentUnpackPath[];
 
