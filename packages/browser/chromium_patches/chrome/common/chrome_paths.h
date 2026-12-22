diff --git a/chrome/common/chrome_paths.h b/chrome/common/chrome_paths.h
index 514340c29d25276970afa4a219c0a87d3a247737..a2755031c18e1bda97c9e192f515a92895401322 100644
--- a/chrome/common/chrome_paths.h
+++ b/chrome/common/chrome_paths.h
@@ -133,6 +133,9 @@ enum {
                           // dynamic patching is enabled; not available in
                           // other processes.
 #endif
+  DIR_SUMO_BUNDLED_EXTENSIONS,  // Directory containing bundled Sumo
+                                     // extension CRX files for immediate
+                                     // installation on first run.
   PATH_END
 };
 
