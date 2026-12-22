diff --git a/components/browser_sync/common_controller_builder.cc b/components/browser_sync/common_controller_builder.cc
index 9021e6ea0a82905121630bda8227f971b330f74e..773c32e0fd967fdfa24c7ae9ef8ac777ceb8f4a0 100644
--- a/components/browser_sync/common_controller_builder.cc
+++ b/components/browser_sync/common_controller_builder.cc
@@ -15,6 +15,8 @@
 #include "base/task/sequenced_task_runner.h"
 #include "base/task/task_traits.h"
 #include "base/task/thread_pool.h"
+#include "brave/components/history/core/browser/sync/brave_history_data_type_controller.h"
+#include "brave/components/history/core/browser/sync/brave_history_delete_directives_data_type_controller.h"
 #include "components/account_settings/account_setting_service.h"
 #include "components/autofill/core/browser/data_manager/autofill_ai/personal_context_entity_metadata_manager.h"
 #include "components/autofill/core/browser/payments/autofill_wallet_data_type_controller.h"
@@ -750,7 +752,7 @@ CommonControllerBuilder::CreateBookmarksDataTypeController() {
 std::unique_ptr<syncer::DataTypeController>
 CommonControllerBuilder::CreateHistoryDataTypeController(
     syncer::SyncService* sync_service) {
-  return std::make_unique<history::HistoryDataTypeController>(
+  return std::make_unique<history::BraveHistoryDataTypeController>(
       sync_service, history_service_.value(), pref_service_.value());
 }
 
@@ -758,7 +760,8 @@ std::unique_ptr<syncer::DataTypeController>
 CommonControllerBuilder::CreateHistoryDeleteDirectivesDataTypeController(
     syncer::SyncService* sync_service,
     version_info::Channel channel) {
-  return std::make_unique<history::HistoryDeleteDirectivesDataTypeController>(
+  return std::make_unique<
+      history::BraveHistoryDeleteDirectivesDataTypeController>(
       base::BindRepeating(&syncer::ReportUnrecoverableError, channel),
       sync_service, data_type_store_service_.value(), history_service_.value(),
       pref_service_.value());
