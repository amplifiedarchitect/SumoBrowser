diff --git a/components/sync/engine/cycle/status_controller.cc b/components/sync/engine/cycle/status_controller.cc
index f71c3b89f640a030de1fa1a9d6287798ea5bb329..a609e82a8ac4e164c0f2264b8ec3a512b59d29d6 100644
--- a/components/sync/engine/cycle/status_controller.cc
+++ b/components/sync/engine/cycle/status_controller.cc
@@ -75,6 +75,13 @@ int StatusController::num_server_conflicts() const {
   return model_neutral_.num_server_conflicts;
 }
 
+const std::string& StatusController::get_last_server_error_message() const {
+  return model_neutral_.last_server_error_message;
+}
 
+void StatusController::set_last_server_error_message(
+    const std::string& message) {
+  model_neutral_.last_server_error_message = message;
+}
 
 }  // namespace syncer
