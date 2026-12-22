diff --git a/chrome/browser/devtools/chrome_devtools_session.cc b/chrome/browser/devtools/chrome_devtools_session.cc
index deb417321f147d5a1c7db23cead34bfd28b43fa9..8d22f08aa04de2c5fc44e09d4cf5edaca503248f 100644
--- a/chrome/browser/devtools/chrome_devtools_session.cc
+++ b/chrome/browser/devtools/chrome_devtools_session.cc
@@ -15,13 +15,17 @@
 #include "chrome/browser/devtools/features.h"
 #include "chrome/browser/devtools/protocol/ads_handler.h"
 #include "chrome/browser/devtools/protocol/autofill_handler.h"
+#include "chrome/browser/devtools/protocol/bookmarks_handler.h"
 #include "chrome/browser/devtools/protocol/browser_handler.h"
 #include "chrome/browser/devtools/protocol/cast_handler.h"
 #include "chrome/browser/devtools/protocol/emulation_handler.h"
 #include "chrome/browser/devtools/protocol/extensions_handler.h"
+#include "chrome/browser/devtools/protocol/history_handler.h"
 #include "chrome/browser/devtools/protocol/page_handler.h"
 #include "chrome/browser/devtools/protocol/pwa_handler.h"
 #include "chrome/browser/devtools/protocol/security_handler.h"
+#include "chrome/browser/devtools/protocol/shields_handler.h"
+#include "chrome/browser/devtools/protocol/tor_handler.h"
 #include "chrome/browser/devtools/protocol/storage_handler.h"
 #include "chrome/browser/devtools/protocol/system_info_handler.h"
 #include "chrome/browser/devtools/protocol/target_handler.h"
@@ -100,6 +104,11 @@ ChromeDevToolsSession::ChromeDevToolsSession(
   }
   // Keep in sync with
   // `ChromeDevToolsSessionAndroid::ChromeDevToolsSessionAndroid()`.
+  if (agent_host->GetType() == content::DevToolsAgentHost::kTypeBrowser &&
+      channel->GetClient()->IsTrusted()) {
+    autofill_handler_ =
+        std::make_unique<AutofillHandler>(dispatcher(), agent_host->GetId());
+  }
   if (IsDomainAvailableToUntrustedClient<ExtensionsHandler>() ||
       channel->GetClient()->IsTrusted()) {
     extensions_handler_ = std::make_unique<ExtensionsHandler>(
@@ -122,6 +131,26 @@ ChromeDevToolsSession::ChromeDevToolsSession(
     browser_handler_ =
         std::make_unique<BrowserHandler>(dispatcher(), agent_host->GetId());
   }
+  if (IsDomainAvailableToUntrustedClient<BookmarksHandler>() ||
+      channel->GetClient()->IsTrusted()) {
+    bookmarks_handler_ =
+        std::make_unique<BookmarksHandler>(dispatcher(), agent_host->GetId());
+  }
+  if (IsDomainAvailableToUntrustedClient<HistoryHandler>() ||
+      channel->GetClient()->IsTrusted()) {
+    history_handler_ =
+        std::make_unique<HistoryHandler>(dispatcher(), agent_host->GetId());
+  }
+  if (IsDomainAvailableToUntrustedClient<ShieldsHandler>() ||
+      channel->GetClient()->IsTrusted()) {
+    shields_handler_ =
+        std::make_unique<ShieldsHandler>(dispatcher(), agent_host->GetId());
+  }
+  if (IsDomainAvailableToUntrustedClient<TorHandler>() ||
+      channel->GetClient()->IsTrusted()) {
+    tor_handler_ =
+        std::make_unique<TorHandler>(dispatcher(), agent_host->GetId());
+  }
   if (IsDomainAvailableToUntrustedClient<SystemInfoHandler>() ||
       channel->GetClient()->IsTrusted()) {
     system_info_handler_ = std::make_unique<SystemInfoHandler>(dispatcher());
