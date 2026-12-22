diff --git a/chrome/browser/profiles/profile.h b/chrome/browser/profiles/profile.h
index 220bd65a59e6c6cdbd551bb260bfa188ed668c71..491e834a99b896fe130c872d260fc345333920d6 100644
--- a/chrome/browser/profiles/profile.h
+++ b/chrome/browser/profiles/profile.h
@@ -200,9 +200,14 @@ class Profile : public content::BrowserContext {
   // the profile is initialized asynchronously.
   // Can return null if `create_mode` is kSynchronous and the creation of
   // the profile directory fails.
+  // Sumo: `create_if_missing=false` is an existing-only load. In either
+  // mode it never creates the profile directory and returns null if it is
+  // missing; ProfileImpl re-checks the directory and prefs once they load, so
+  // a directory removed mid-load is not recreated either.
   static std::unique_ptr<Profile> CreateProfile(const base::FilePath& path,
                                                 Delegate* delegate,
-                                                CreateMode create_mode);
+                                                CreateMode create_mode,
+                                                bool create_if_missing = true);
 
   // Returns the profile corresponding to the given browser context.
   static Profile* FromBrowserContext(content::BrowserContext* browser_context);
