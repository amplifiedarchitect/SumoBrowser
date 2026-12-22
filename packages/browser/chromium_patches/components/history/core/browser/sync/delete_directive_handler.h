diff --git a/components/history/core/browser/sync/delete_directive_handler.h b/components/history/core/browser/sync/delete_directive_handler.h
index a9ad56c7d1073dc39354e9f8c54dfa64249c5585..b4bfdda2f830b51d4a796e3f9042166fa330d5dc 100644
--- a/components/history/core/browser/sync/delete_directive_handler.h
+++ b/components/history/core/browser/sync/delete_directive_handler.h
@@ -53,6 +53,7 @@ class DeleteDirectiveHandler final : public syncer::SyncableService {
 
   // Create delete directives for the deletion of visits in the time range
   // specified by `begin_time` and `end_time`.
+  bool CreateUrlDeleteDirective_ChromiumImpl(const GURL& url);
   bool CreateTimeRangeDeleteDirective(base::Time begin_time,
                                       base::Time end_time);
 
