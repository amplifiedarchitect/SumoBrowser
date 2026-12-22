diff --git a/chrome/browser/profiles/profile_impl.cc b/chrome/browser/profiles/profile_impl.cc
index cb7acf49f1845db75648d5c395a5b3eed7b8ae5c..2d0702b7b83411dc2ace5972b8302cd2cf4eb094 100644
--- a/chrome/browser/profiles/profile_impl.cc
+++ b/chrome/browser/profiles/profile_impl.cc
@@ -359,7 +359,8 @@ GetTestingCloudPolicyManagerFactory() {
 // static
 std::unique_ptr<Profile> Profile::CreateProfile(const base::FilePath& path,
                                                 Delegate* delegate,
-                                                CreateMode create_mode) {
+                                                CreateMode create_mode,
+                                                bool create_if_missing) {
   TRACE_EVENT1("browser,startup", "Profile::CreateProfile", "profile_path",
                path.AsUTF8Unsafe());
 
@@ -370,9 +371,24 @@ std::unique_ptr<Profile> Profile::CreateProfile(const base::FilePath& path,
       base::ThreadPool::CreateSequencedTaskRunner(
           {base::TaskShutdownBehavior::BLOCK_SHUTDOWN, base::MayBlock()});
   base::Time creation_time = base::Time::Now();
+  if (!create_if_missing) {
+    // Sumo existing-only load: enforce it at the directory-creation seam,
+    // not merely in the CDP handler, because deferred ProfileManager loads
+    // reach this much later. The directory must exist now, and neither case
+    // below may create it if it disappears after this check.
+    ScopedAllowBlockingForProfile allow_io;
+    if (!base::DirectoryExists(path)) {
+      return nullptr;
+    }
+    creation_time = GetCreationTimeForPath(path);
+  }
   switch (create_mode) {
     case CreateMode::kAsynchronous:
       CHECK(delegate, base::NotFatalUntil::M162);
+      if (!create_if_missing) {
+        // Skip CreateProfileDirectory, which recreates a missing directory.
+        break;
+      }
       creation_time = CreateProfileDirectory(io_task_runner.get(), path, true);
       break;
     case CreateMode::kSynchronous:
@@ -382,7 +398,7 @@ std::unique_ptr<Profile> Profile::CreateProfile(const base::FilePath& path,
         // TODO(rogerta): http://crbug.com/40293891 - Bad things happen if we
         // can't write to the profile directory.  We should eventually be able
         // to run in this situation.
-        if (!base::CreateDirectory(path)) {
+        if (!create_if_missing || !base::CreateDirectory(path)) {
           return nullptr;
         }
 
@@ -392,7 +408,8 @@ std::unique_ptr<Profile> Profile::CreateProfile(const base::FilePath& path,
   }
 
   std::unique_ptr<Profile> profile = base::WrapUnique(new ProfileImpl(
-      path, delegate, create_mode, creation_time, io_task_runner));
+      path, delegate, create_mode, creation_time, io_task_runner,
+      create_if_missing));
   return profile;
 }
 
@@ -472,8 +489,10 @@ ProfileImpl::ProfileImpl(
     Delegate* delegate,
     CreateMode create_mode,
     base::Time path_creation_time,
-    scoped_refptr<base::SequencedTaskRunner> io_task_runner)
+    scoped_refptr<base::SequencedTaskRunner> io_task_runner,
+    bool create_if_missing)
     : Profile(path, /*otr_profile_id=*/nullptr),
+      create_if_missing_(create_if_missing),
       path_creation_time_(path_creation_time),
       io_task_runner_(std::move(io_task_runner)),
       start_time_(base::Time::Now()),
@@ -816,7 +835,13 @@ void ProfileImpl::DoFinalInit(CreateMode create_mode) {
   // to PathService.
   chrome::GetUserCacheDirectory(GetPath(), &base_cache_path);
   // Always create the cache directory asynchronously.
-  CreateProfileDirectory(io_task_runner_.get(), base_cache_path, false);
+  // A cache path inside the profile must not recreate a deleted profile root
+  // during an existing-only load. Independent platform cache roots keep their
+  // normal initialization behavior.
+  if (create_if_missing_ ||
+      (base_cache_path != GetPath() && !GetPath().IsParent(base_cache_path))) {
+    CreateProfileDirectory(io_task_runner_.get(), base_cache_path, false);
+  }
 
   // Initialize components that depend on the current value.
   UpdateSupervisedUserIdInStorage();
@@ -1245,6 +1270,18 @@ void ProfileImpl::OnSyncToSigninMigrationMaybeCompleted(
 
 void ProfileImpl::OnPrefsLoaded(CreateMode create_mode, bool success) {
   TRACE_EVENT0("browser", "ProfileImpl::OnPrefsLoaded");
+  if (success && !create_if_missing_) {
+    // The directory can disappear while prefs are read off the UI thread.
+    // Reject before final initialization, which otherwise creates services,
+    // writes default prefs and makes a missing profile look newly created.
+    ScopedAllowBlockingForProfile allow_io;
+    // IsNewProfile also treats a process-wide first run as onboarding a new
+    // profile, even when its prefs already exist. Only the store's actual
+    // initialization result determines whether this load created defaults.
+    success = base::DirectoryExists(GetPath()) &&
+              GetPrefs()->GetInitializationStatus() ==
+                  PrefService::INITIALIZATION_STATUS_SUCCESS;
+  }
   if (!success) {
     if (delegate_)
       delegate_->OnProfileCreationFinished(this, create_mode, false, false);
