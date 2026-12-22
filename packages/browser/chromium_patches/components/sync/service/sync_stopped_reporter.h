diff --git a/components/sync/service/sync_stopped_reporter.h b/components/sync/service/sync_stopped_reporter.h
index 3c2f6d17c768cdc47c9971afea83b161c9ab67e5..b6042fc7e34f56e6a80bda7ac7c5df5c1a07cf96 100644
--- a/components/sync/service/sync_stopped_reporter.h
+++ b/components/sync/service/sync_stopped_reporter.h
@@ -34,13 +34,13 @@ class SyncStoppedReporter {
   SyncStoppedReporter(const SyncStoppedReporter&) = delete;
   SyncStoppedReporter& operator=(const SyncStoppedReporter&) = delete;
 
-  ~SyncStoppedReporter();
+  virtual ~SyncStoppedReporter();
 
   // Inform the sync server that sync was stopped on this device.
   // `access_token`, `cache_guid`, and `birthday` must not be empty.
-  void ReportSyncStopped(const std::string& access_token,
-                         const std::string& cache_guid,
-                         const std::string& birthday);
+  virtual void ReportSyncStopped(const std::string& access_token,
+                                 const std::string& cache_guid,
+                                 const std::string& birthday);
 
   // Convert the base sync URL into the sync event URL.
   // Public so tests can use it.
