diff --git a/components/sync/engine/data_type_worker.h b/components/sync/engine/data_type_worker.h
index 73d8219c5822d4c4dda60c242baccea19d8bd4e6..a0e83d25c9e2c7f02b652a519a88d07fefa38f7d 100644
--- a/components/sync/engine/data_type_worker.h
+++ b/components/sync/engine/data_type_worker.h
@@ -13,6 +13,7 @@
 #include <string>
 #include <vector>
 
+#include "base/gtest_prod_util.h"
 #include "base/memory/raw_ptr.h"
 #include "base/memory/ref_counted.h"
 #include "base/memory/weak_ptr.h"
@@ -31,6 +32,14 @@
 #include "components/sync/engine/update_handler.h"
 #include "components/sync/protocol/data_type_state.pb.h"
 
+// Brave's worker tests (brave/components/sync/engine) are friends of this class.
+namespace syncer {
+
+FORWARD_DECLARE_TEST(BraveDataTypeWorkerTest, ResetProgressMarker);
+FORWARD_DECLARE_TEST(BraveDataTypeWorkerTest, ResetProgressMarkerMaxPeriod);
+
+}  // namespace syncer
+
 namespace sync_pb {
 class DataTypeContext;
 class DataTypeProgressMarker;
@@ -218,6 +227,11 @@ class DataTypeWorker : public UpdateHandler,
   static constexpr size_t kMaxPendingInvalidations = 10u;
 
  private:
+  friend class BraveDataTypeWorker;
+  friend class BraveDataTypeWorkerTest;
+  FRIEND_TEST_ALL_PREFIXES(BraveDataTypeWorkerTest, ResetProgressMarker);
+  FRIEND_TEST_ALL_PREFIXES(BraveDataTypeWorkerTest,
+                           ResetProgressMarkerMaxPeriod);
   struct UnknownEncryptionKeyInfo {
     // Not increased if the cryptographer knows it's in a pending state
     // (cf. Cryptographer::CanEncrypt()).
@@ -289,7 +303,7 @@ class DataTypeWorker : public UpdateHandler,
   void DeduplicatePendingUpdatesBasedOnOriginatorClientItemId();
 
   // Callback for when our contribution gets a response.
-  void OnCommitResponse(
+  virtual void OnCommitResponse(
       const CommitResponseDataList& committed_response_list,
       const FailedCommitResponseDataList& error_response_list);
 
