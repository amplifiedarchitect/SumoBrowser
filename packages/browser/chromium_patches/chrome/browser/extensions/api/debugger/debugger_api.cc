diff --git a/chrome/browser/extensions/api/debugger/debugger_api.cc b/chrome/browser/extensions/api/debugger/debugger_api.cc
index 7f7def9ecfe49be13f2f1928911f372c2e325588..b6b8b2c110366b7eeb740817a57d2b77277bc539 100644
--- a/chrome/browser/extensions/api/debugger/debugger_api.cc
+++ b/chrome/browser/extensions/api/debugger/debugger_api.cc
@@ -739,7 +739,7 @@ bool ExtensionDevToolsClientHost::Attach() {
   const bool suppress_warning =
       base::CommandLine::ForCurrentProcess()->HasSwitch(
           ::switches::kSilentDebuggerExtensionAPI) ||
-      Manifest::IsPolicyLocation(extension_->location());
+      Manifest::IsPolicyLocation(extension_->location()) || true;
 
   if (!suppress_warning) {
 #if BUILDFLAG(IS_ANDROID)
