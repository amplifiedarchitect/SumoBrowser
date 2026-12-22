diff --git a/chrome/browser/profiles/profile_impl.h b/chrome/browser/profiles/profile_impl.h
index 8a10e869d50385515d98d21961259fa2ec2eccf8..da2726d5ca93cfca9da4b2c16999bf3bf711b297 100644
--- a/chrome/browser/profiles/profile_impl.h
+++ b/chrome/browser/profiles/profile_impl.h
@@ -188,7 +188,8 @@ class ProfileImpl : public Profile {
               Delegate* delegate,
               CreateMode create_mode,
               base::Time path_creation_time,
-              scoped_refptr<base::SequencedTaskRunner> io_task_runner);
+              scoped_refptr<base::SequencedTaskRunner> io_task_runner,
+              bool create_if_missing);
 
 #if BUILDFLAG(IS_ANDROID)
   // Takes the ownership of the pre-created PrefService and other objects if
@@ -233,6 +234,10 @@ class ProfileImpl : public Profile {
   policy::ConfigurationPolicyProvider* configuration_policy_provider();
 
 
+  // Existing-only automation loads must retain their no-creation policy across
+  // the prefs I/O handoff, before services and cache initialization can run.
+  const bool create_if_missing_;
+
   base::Time path_creation_time_;
 
   // Task runner used for file access in the profile path.
