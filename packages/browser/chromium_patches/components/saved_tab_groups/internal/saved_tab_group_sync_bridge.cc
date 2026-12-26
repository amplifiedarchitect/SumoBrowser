diff --git a/components/saved_tab_groups/internal/saved_tab_group_sync_bridge.cc b/components/saved_tab_groups/internal/saved_tab_group_sync_bridge.cc
index 9bd5ed6eadf515e7a85a7559b8b722995d71cb90..74a35fb49306f79fc5098becd5047ec44ab0d9ec 100644
--- a/components/saved_tab_groups/internal/saved_tab_group_sync_bridge.cc
+++ b/components/saved_tab_groups/internal/saved_tab_group_sync_bridge.cc
@@ -304,45 +304,13 @@
 
 void SavedTabGroupSyncBridge::ApplyDisableSyncChanges(
     std::unique_ptr<syncer::MetadataChangeList> delete_metadata_change_list) {
-  // Close the local groups that were created before sign-in.
-  // They should still exist in sync server.
+  // Sumo: leaving a sync chain keeps every group and its tabs. The chain may be
+  // another computer's, so nothing brings a closed group back.
   CHECK(!ongoing_write_batch_);
   base::ScopedClosureRunner scoped_write_batch_destroy_runner =
       MaybeCreateScopedWriteBatch(/*commit_write_batch_on_destroy=*/true,
                                   std::move(delete_metadata_change_list));
 
-  std::vector<base::Uuid> groups_to_close_locally;
-  for (const SavedTabGroup* group : model_wrapper_->GetTabGroups()) {
-    if (group->created_before_syncing_tab_groups()) {
-      continue;
-    }
-
-    groups_to_close_locally.emplace_back(group->saved_guid());
-  }
-
-  for (const base::Uuid& group_id : groups_to_close_locally) {
-    // This group should be closed locally. Remove it from model and storage and
-    // close all the tabs.
-    const SavedTabGroup* group = model_wrapper_->GetGroup(group_id);
-    std::vector<base::Uuid> tabs_to_close_locally;
-    for (const SavedTabGroupTab& tab : group->saved_tabs()) {
-      tabs_to_close_locally.emplace_back(tab.saved_tab_guid());
-    }
-
-    // The group could have been deleted when the last tab was closed, hence
-    // double check before calling RemoveGroup().
-    if (model_wrapper_->GetGroup(group_id)) {
-      model_wrapper_->RemoveGroup(group_id);
-    }
-
-    // Remove the tabs from storage.
-    for (const base::Uuid& tab_id : tabs_to_close_locally) {
-      ongoing_write_batch_->DeleteData(tab_id.AsLowercaseString());
-    }
-
-    ongoing_write_batch_->DeleteData(group_id.AsLowercaseString());
-  }
-
   // Reset the cache guids for groups and tabs on sign-out.
   UpdateLocalCacheGuidForGroups(ongoing_write_batch_.get());
 }
