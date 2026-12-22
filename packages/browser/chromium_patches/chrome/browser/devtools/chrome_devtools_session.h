diff --git a/chrome/browser/devtools/chrome_devtools_session.h b/chrome/browser/devtools/chrome_devtools_session.h
index f703912a1b785a1f17c786b9645c84a2f38aa2d4..415c9ce4643dbe57850f2b6659d277161b99599c 100644
--- a/chrome/browser/devtools/chrome_devtools_session.h
+++ b/chrome/browser/devtools/chrome_devtools_session.h
@@ -16,13 +16,17 @@ class DevToolsAgentHostClientChannel;
 
 class AdsHandler;
 class AutofillHandler;
+class BookmarksHandler;
 class EmulationHandler;
 class BrowserHandler;
 class CastHandler;
 class ExtensionsHandler;
 class PageHandler;
+class HistoryHandler;
 class PWAHandler;
 class SecurityHandler;
+class ShieldsHandler;
+class TorHandler;
 class StorageHandler;
 class SystemInfoHandler;
 class TargetHandler;
@@ -44,13 +48,17 @@ class ChromeDevToolsSession : public ChromeDevToolsSessionBase {
  private:
   std::unique_ptr<AdsHandler> ads_handler_;
   std::unique_ptr<AutofillHandler> autofill_handler_;
+  std::unique_ptr<BookmarksHandler> bookmarks_handler_;
   std::unique_ptr<ExtensionsHandler> extensions_handler_;
   std::unique_ptr<BrowserHandler> browser_handler_;
   std::unique_ptr<CastHandler> cast_handler_;
   std::unique_ptr<EmulationHandler> emulation_handler_;
+  std::unique_ptr<HistoryHandler> history_handler_;
   std::unique_ptr<PageHandler> page_handler_;
   std::unique_ptr<PWAHandler> pwa_handler_;
   std::unique_ptr<SecurityHandler> security_handler_;
+  std::unique_ptr<ShieldsHandler> shields_handler_;
+  std::unique_ptr<TorHandler> tor_handler_;
   std::unique_ptr<StorageHandler> storage_handler_;
   std::unique_ptr<SystemInfoHandler> system_info_handler_;
   std::unique_ptr<TargetHandler> target_handler_;
