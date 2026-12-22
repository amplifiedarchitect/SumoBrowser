diff --git a/components/sync/engine/data_type_registry.cc b/components/sync/engine/data_type_registry.cc
index edf6336773c431b98270fa837fb66a52e6a47be6..2e9bc53e370d0f3409bb1b988273237a9f9edc81 100644
--- a/components/sync/engine/data_type_registry.cc
+++ b/components/sync/engine/data_type_registry.cc
@@ -13,6 +13,7 @@
 #include "base/logging.h"
 #include "base/metrics/histogram_functions.h"
 #include "base/time/time.h"
+#include "brave/components/sync/engine/brave_data_type_worker.h"
 #include "components/sync/engine/cryptographer.h"
 #include "components/sync/engine/data_type_activation_response.h"
 #include "components/sync/engine/data_type_processor.h"
@@ -49,7 +50,7 @@ void DataTypeRegistry::ConnectDataType(
   DVLOG(1) << "Enabling an off-thread sync type: "
            << DataTypeToDebugString(type);
 
-  auto worker = std::make_unique<DataTypeWorker>(
+  auto worker = std::make_unique<BraveDataTypeWorker>(
       type, activation_response->data_type_state,
       sync_encryption_handler_->GetCryptographer(),
       sync_encryption_handler_->GetEncryptedTypes().Has(type),
