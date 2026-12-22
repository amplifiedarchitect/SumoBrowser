diff --git a/components/sync/engine/cycle/model_neutral_state.h b/components/sync/engine/cycle/model_neutral_state.h
index e4215f3cbe744a5c52e24236cbe0c59ad21a8b3d..3e7c2cf2c527246b63876bd48577743f5ccc57ce 100644
--- a/components/sync/engine/cycle/model_neutral_state.h
+++ b/components/sync/engine/cycle/model_neutral_state.h
@@ -38,6 +38,7 @@ struct ModelNeutralState {
   // Records the most recent results of GetKey, PostCommit and GetUpdates
   // commands.
   bool last_get_key_failed = false;
+  std::string last_server_error_message;
   SyncerError last_download_updates_result = SyncerError::Success();
   SyncerError commit_result = SyncerError::Success();
 
