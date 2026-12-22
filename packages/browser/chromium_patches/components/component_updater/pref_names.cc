diff --git a/components/component_updater/pref_names.cc b/components/component_updater/pref_names.cc
index 1844cb5a181ed3c8aeb0da6dfc6891ec2797896a..55ccf0b628d3100cfe102fff6abb6f6f5e52e73c 100644
--- a/components/component_updater/pref_names.cc
+++ b/components/component_updater/pref_names.cc
@@ -12,6 +12,12 @@ namespace prefs {
 constexpr char kComponentUpdatesEnabled[] =
     "component_updates.component_updates_enabled";
 
+// Sumo: the "Google component updates" switch. While false, no update checks,
+// downloads or pings (Widevine, CRLSet, safety lists...); components already on
+// disk keep loading. Set from the agent's Settings > Advanced page.
+constexpr char kSumoComponentUpdatesEnabled[] =
+    "sumo.component_updates_enabled";
+
 // String that represents the recovery component last downloaded version. This
 // takes the usual 'a.b.c.d' notation.
 constexpr char kRecoveryComponentVersion[] = "recovery_component.version";
