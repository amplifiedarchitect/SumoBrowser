diff --git a/components/sync/model/metadata_batch.h b/components/sync/model/metadata_batch.h
index 8a82947e7128c5f58076a0cace0c55db01d734fa..546906e4a09bd18f325134731a5adfc16823b95f 100644
--- a/components/sync/model/metadata_batch.h
+++ b/components/sync/model/metadata_batch.h
@@ -46,6 +46,7 @@ class MetadataBatch {
   const sync_pb::DataTypeState& GetDataTypeState() const;
 
   // Set the DataTypeState for this batch.
+  void ClearProgressToken();
   void SetDataTypeState(const sync_pb::DataTypeState& state);
 
  private:
