diff --git a/components/sync/engine/syncer_proto_util.cc b/components/sync/engine/syncer_proto_util.cc
index 9ed56238c61450e2d9ece4ed1cca2f6a82e84ee2..69d871175faeaeeb0fe4f7ff09b2e06a3da001ba 100644
--- a/components/sync/engine/syncer_proto_util.cc
+++ b/components/sync/engine/syncer_proto_util.cc
@@ -277,6 +277,7 @@ SyncerError SyncerProtoUtil::HandleClientToServerMessageResponse(
 
   SyncProtocolError sync_protocol_error =
       GetProtocolErrorFromResponse(response, cycle->context());
+  SaveServerErrorMessage(response, cycle->mutable_status_controller());
 
   // Inform the delegate of the error we got.
   cycle->delegate()->OnSyncProtocolError(sync_protocol_error);
@@ -589,4 +590,15 @@ std::string SyncerProtoUtil::ClientToServerResponseDebugString(
   return output;
 }
 
+// static
+void SyncerProtoUtil::SaveServerErrorMessage(
+    const sync_pb::ClientToServerResponse& response,
+    StatusController* status_controller) {
+  if (response.has_error_message()) {
+    status_controller->set_last_server_error_message(response.error_message());
+  } else {
+    status_controller->set_last_server_error_message(std::string());
+  }
+}
+
 }  // namespace syncer
