diff --git a/chrome/common/chrome_paths.cc b/chrome/common/chrome_paths.cc
index a7aa254e4e58ef3ca1ba697283a5da48424a5aef..b4cde6eccee59fb65733f587f4c1cb775f05da4b 100644
--- a/chrome/common/chrome_paths.cc
+++ b/chrome/common/chrome_paths.cc
@@ -523,6 +523,19 @@ bool PathProvider(int key, base::FilePath* result) {
       create_dir = true;
       break;
 
+    case chrome::DIR_SUMO_BUNDLED_EXTENSIONS:
+#if BUILDFLAG(IS_MAC)
+      cur = base::apple::FrameworkBundlePath();
+      cur = cur.Append(FILE_PATH_LITERAL("Resources"))
+                .Append(FILE_PATH_LITERAL("sumo_extensions"));
+#else
+      if (!base::PathService::Get(base::DIR_MODULE, &cur)) {
+        return false;
+      }
+      cur = cur.Append(FILE_PATH_LITERAL("sumo_extensions"));
+#endif
+      break;
+
     default:
       return false;
   }
