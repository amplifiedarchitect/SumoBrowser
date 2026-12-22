diff --git a/components/sync/model/metadata_batch.cc b/components/sync/model/metadata_batch.cc
index 156dbbd94cdcecf3855e7a0b58677e079cb48dc1..c1d791bf1da8b2d04a5869f8ac02a68c08a75b20 100644
--- a/components/sync/model/metadata_batch.cc
+++ b/components/sync/model/metadata_batch.cc
@@ -39,4 +39,8 @@ void MetadataBatch::SetDataTypeState(const sync_pb::DataTypeState& state) {
   state_ = state;
 }
 
+void MetadataBatch::ClearProgressToken() {
+  state_.mutable_progress_marker()->clear_token();
+}
+
 }  // namespace syncer
