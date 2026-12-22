diff --git a/components/sync/engine/cycle/status_controller.h b/components/sync/engine/cycle/status_controller.h
index 94385f2971a63e5abfd1198ae282e25392f20e2e..2bd4ae88c2b0619753d2450e48b13f16faf42b61 100644
--- a/components/sync/engine/cycle/status_controller.h
+++ b/components/sync/engine/cycle/status_controller.h
@@ -67,6 +67,10 @@ class StatusController {
   // Server communication status tracking.
   void set_last_get_key_failed(bool failed);
   void set_last_download_updates_result(const SyncerError result);
+  void set_last_server_error_message(const std::string& message);
+
+ public:
+  const std::string& get_last_server_error_message() const;
   void set_commit_result(const SyncerError result);
 
   void UpdateStartTime();
