diff --git a/tools/gritsettings/resource_ids.spec b/tools/gritsettings/resource_ids.spec
index babc605a472a3c141af803d0d23dd67e1a35a7e2..65ea81dc63451ff378340922640e405a11fca373 100644
--- a/tools/gritsettings/resource_ids.spec
+++ b/tools/gritsettings/resource_ids.spec
@@ -189,6 +189,10 @@
   "chrome/browser/indigo/resources/browser_resources.grd": {
     "includes": [2640],
   },
+  "<(SHARED_INTERMEDIATE_DIR)/chrome/browser/sumo/onboarding/resources.grd": {
+    "META": {"sizes": {"includes": [20]}},
+    "includes": [2680],
+  },
   # END chrome/browser section.
 
   # START chrome/ WebUI resources section
