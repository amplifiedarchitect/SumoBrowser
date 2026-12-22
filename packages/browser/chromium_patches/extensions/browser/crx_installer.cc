diff --git a/extensions/browser/crx_installer.cc b/extensions/browser/crx_installer.cc
index 9b74f8f0b9e87901f6168b5bc2aac4f565a3f906..cbca1bbe160428f6516fcd5a75cd896f2d41bd91 100644
--- a/extensions/browser/crx_installer.cc
+++ b/extensions/browser/crx_installer.cc
@@ -1359,9 +1359,20 @@ void CrxInstaller::ConfirmReEnable() {
   }
 }
 
+void CrxInstaller::set_external_install_priority(
+    ExternalInstallPriority priority) {
+  DCHECK_CURRENTLY_ON(BrowserThread::UI);
+  CHECK(!unpacker_task_runner_);
+  external_install_priority_ = priority;
+}
+
 base::SequencedTaskRunner* CrxInstaller::GetUnpackerTaskRunner() {
   if (!unpacker_task_runner_) {
+    // Foreground external files unblock a visible setup surface. Keep the
+    // historical policy for all other installs, including future updater work;
+    // scheduler urgency must not be encoded in persisted creation flags.
     bool low_priority =
+        external_install_priority_ != ExternalInstallPriority::kForeground &&
         (creation_flags_ & Extension::WAS_INSTALLED_BY_DEFAULT) &&
         !(creation_flags_ & Extension::WAS_INSTALLED_BY_OEM);
     unpacker_task_runner_ = GetOneShotFileTaskRunner(
