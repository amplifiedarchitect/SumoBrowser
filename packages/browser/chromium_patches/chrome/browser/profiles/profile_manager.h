diff --git a/chrome/browser/profiles/profile_manager.h b/chrome/browser/profiles/profile_manager.h
index f0040a4d1c8c260b0aa1686c9ab964a11f677522..fcc837670e767f7d2d87e623d3e30c11789c8396 100644
--- a/chrome/browser/profiles/profile_manager.h
+++ b/chrome/browser/profiles/profile_manager.h
@@ -220,6 +220,15 @@ class ProfileManager : public Profile::Delegate {
                          bool incognito,
                          ProfileLoadedCallback callback);
 
+  // Sumo automation's existing-only load. Unlike LoadProfileByPath, a
+  // load started here never creates the profile directory or default prefs,
+  // even if the directory disappears during asynchronous initialization. The
+  // callback's bool is true only when this call started initialization;
+  // joining a load already in flight, or an already loaded profile, is false.
+  void LoadExistingProfileByPath(
+      const base::FilePath& profile_path,
+      base::OnceCallback<void(Profile*, bool)> callback);
+
   // Creates or loads the profile located at |profile_path|.
   // Should be called on the UI thread.
   // Params:
