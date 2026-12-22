diff --git a/components/history/core/browser/sync/delete_directive_handler.cc b/components/history/core/browser/sync/delete_directive_handler.cc
index b43b4287b5505fd75e8868934ae9bacae10a08fa..aaae342a7d7463b78746efa8dd9e5d60093ca2ce 100644
--- a/components/history/core/browser/sync/delete_directive_handler.cc
+++ b/components/history/core/browser/sync/delete_directive_handler.cc
@@ -418,7 +418,8 @@ bool DeleteDirectiveHandler::CreateTimeRangeDeleteDirective(
   return !error.has_value();
 }
 
-bool DeleteDirectiveHandler::CreateUrlDeleteDirective(const GURL& url) {
+bool DeleteDirectiveHandler::CreateUrlDeleteDirective_ChromiumImpl(
+    const GURL& url) {
   DCHECK(url.is_valid());
   sync_pb::HistoryDeleteDirectiveSpecifics delete_directive;
 
@@ -567,4 +568,8 @@ void DeleteDirectiveHandler::FinishProcessing(
   }
 }
 
+bool DeleteDirectiveHandler::CreateUrlDeleteDirective(const GURL& url) {
+  return false;
+}
+
 }  // namespace history
