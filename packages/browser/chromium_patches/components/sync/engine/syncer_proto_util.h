diff --git a/components/sync/engine/syncer_proto_util.h b/components/sync/engine/syncer_proto_util.h
index 394ba910984e945bc5b5e12836692c428358beee..2f5b36e9802c6a7569a91df298409f468c6d7495 100644
--- a/components/sync/engine/syncer_proto_util.h
+++ b/components/sync/engine/syncer_proto_util.h
@@ -63,6 +63,10 @@ class SyncerProtoUtil {
   static std::string SyncEntityDebugString(const sync_pb::SyncEntity& entry);
 
   // Set the protocol version field in the outgoing message.
+  static void SaveServerErrorMessage(
+      const sync_pb::ClientToServerResponse& response,
+      StatusController* status_controller);
+  friend class BraveSyncServerCommands;
   static void SetProtocolVersion(sync_pb::ClientToServerMessage* msg);
 
  private:
