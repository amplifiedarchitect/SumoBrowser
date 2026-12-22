diff --git a/chrome/browser/chrome_content_browser_client.cc b/chrome/browser/chrome_content_browser_client.cc
index 3e90c02af7d76a1e24a8214ff2ec73f1eaafa316..99cf1eb9a2a35d4e7e39eff37467babea6c60701 100644
--- a/chrome/browser/chrome_content_browser_client.cc
+++ b/chrome/browser/chrome_content_browser_client.cc
@@ -197,6 +197,11 @@
 #include "chrome/browser/site_token_provider/site_token_url_loader_header_client.h"
 #include "chrome/browser/speech/chrome_speech_recognition_manager_delegate.h"
 #include "chrome/browser/speech/on_device_speech_recognition_util.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "chrome/browser/sumo_shields/sumo_adblock_proxying_url_loader_factory.h"
+#if !BUILDFLAG(IS_ANDROID)
+#include "chrome/browser/ui/sumo_tor/sumo_onion_navigation_throttle.h"
+#endif
 #include "chrome/browser/ssl/chrome_security_blocking_page_factory.h"
 #include "chrome/browser/ssl/chrome_security_state_util.h"
 #include "chrome/browser/ssl/https_upgrades_interceptor.h"
@@ -1768,7 +1773,7 @@ void ChromeContentBrowserClient::RegisterLocalStatePrefs(
 void ChromeContentBrowserClient::RegisterProfilePrefs(
     user_prefs::PrefRegistrySyncable* registry) {
   registry->RegisterBooleanPref(prefs::kDisable3DAPIs, false);
-  registry->RegisterBooleanPref(prefs::kEnableHyperlinkAuditing, true);
+  registry->RegisterBooleanPref(prefs::kEnableHyperlinkAuditing, false);
   // Register user prefs for mapping SitePerProcess and IsolateOrigins in
   // user policy in addition to the same named ones in Local State (which are
   // used for mapping the command-line flags).
@@ -5350,8 +5355,76 @@ ChromeContentBrowserClient::GetForcedColorsForWebContents(
       .forced_colors;
 }
 
+// Handles chrome://sumo/* URLs by rewriting to extension URLs.
+// Forward handler: chrome://sumo/ai ->
+// chrome-extension://[id]/options.html
+static bool HandleSumoURL(GURL* url,
+                               content::BrowserContext* browser_context) {
+  if (!url->SchemeIs(content::kChromeUIScheme) ||
+      url->host() != sumo::kSumoHost) {
+    return false;
+  }
+
+  std::string extension_url = sumo::GetSumoExtensionURL(url->path());
+  if (extension_url.empty()) {
+    return false;
+  }
+
+  *url = GURL(extension_url);
+  return true;
+}
+
+// Reverse handler: chrome-extension://[id]/options.html#ai ->
+// chrome://sumo/ai This ensures the virtual URL is shown in the address
+// bar.
+static bool ReverseSumoURL(GURL* url,
+                                content::BrowserContext* browser_context) {
+#if !BUILDFLAG(ENABLE_EXTENSIONS_CORE)
+  // No agent extension without extensions (Android): nothing to show.
+  return false;
+#else
+  if (!url->SchemeIs(extensions::kExtensionScheme)) {
+    return false;
+  }
+
+  std::string virtual_url =
+      sumo::GetSumoVirtualURL(url->host(), url->path(), url->ref());
+  if (virtual_url.empty()) {
+    return false;
+  }
+
+  *url = GURL(virtual_url);
+  return true;
+#endif  // !BUILDFLAG(ENABLE_EXTENSIONS_CORE)
+}
+
+// Sumo: sumo://<page> opens chrome://<page> (sumo: is not a standard scheme, so
+// the text after it is kept as typed), then chrome://sumo/* goes on to the
+// agent's page.
+static bool HandleSumoScheme(GURL* url,
+                             content::BrowserContext* browser_context) {
+  if (!url->SchemeIs(chrome::kSumoUIScheme)) {
+    return false;
+  }
+  *url = GURL(base::StrCat({content::kChromeUIScheme,
+                            url->spec().substr(url->scheme().size())}));
+  HandleSumoURL(url, browser_context);
+  return true;
+}
+
+// After the commit, the entry's virtual URL is the chrome:// page (or the
+// agent page's chrome://sumo/* URL); the address bar shows it as sumo://.
+static bool ReverseSumoScheme(GURL* url,
+                              content::BrowserContext* browser_context) {
+  return ReverseSumoURL(url, browser_context) ||
+         url->SchemeIs(content::kChromeUIScheme);
+}
+
 void ChromeContentBrowserClient::BrowserURLHandlerCreated(
     BrowserURLHandler* handler) {
+  // Sumo: first, so a sumo:// URL never reaches the other handlers as typed.
+  handler->AddHandlerPair(&HandleSumoScheme, &ReverseSumoScheme);
+
   // The group policy NTP URL handler must be registered before the other NTP
   // URL handlers below. Also register it before the "parts" handlers, so the
   // NTP policy takes precedence over extensions that override the NTP.
@@ -5366,6 +5439,13 @@ void ChromeContentBrowserClient::BrowserURLHandlerCreated(
   handler->AddHandlerPair(&HandleChromeAboutAndChromeSyncRewrite,
                           BrowserURLHandler::null_handler());
 
+  // Handler to rewrite chrome://sumo/* to extension URLs.
+  handler->AddHandlerPair(&HandleSumoURL, &ReverseSumoURL);
+  // Reverse-only handler for when extension opens its URL directly
+  // (e.g., chrome.tabs.create({url: 'options.html#ai'}))
+  handler->AddHandlerPair(BrowserURLHandler::null_handler(),
+                          &ReverseSumoURL);
+
 #if BUILDFLAG(IS_ANDROID)
   // Handler to rewrite chrome://newtab and chrome-native:// URLs on Android.
   handler->AddHandlerPair(&chrome::android::HandleAndroidNativePageURL,
@@ -5911,6 +5991,10 @@ void ChromeContentBrowserClient::RemovePresentationObserver(
 void ChromeContentBrowserClient::CreateThrottlesForNavigation(
     content::NavigationThrottleRegistry& registry) {
   CreateAndAddChromeThrottlesForNavigation(registry);
+#if !BUILDFLAG(IS_ANDROID)
+  // Sumo: .onion outside Tor windows never reaches the system DNS resolver.
+  sumo_tor::SumoOnionNavigationThrottle::MaybeCreateAndAdd(registry);
+#endif
 }
 
 void ChromeContentBrowserClient::CreateThrottlesForCommitWithoutUrlLoader(
@@ -7083,6 +7167,12 @@ void ChromeContentBrowserClient::WillCreateURLLoaderFactory(
   }
 #endif
 
+  // Sumo Shields: insert the ad/tracker-blocking proxy ahead of the terminal
+  // network factory so subresource and sub-frame requests can be evaluated
+  // against the adblock engine. No-ops when shields are disabled.
+  sumo_shields::SumoAdblockProxyingURLLoaderFactory::MaybeProxyRequest(
+      frame, browser_context, type == URLLoaderFactoryType::kNavigation,
+      request_initiator, isolation_info, factory_builder);
   // Install the HTTP Header Injection proxying factory.
   enterprise_custom_headers::HttpHeaderInjectionProxyingURLLoaderFactory::
       MaybeProxyRequest(browser_context, factory_builder);
@@ -8704,6 +8794,15 @@ content::ContentBrowserClient::LocalNetworkAccessRequestPolicyOverride
 ChromeContentBrowserClient::ShouldOverrideLocalNetworkAccessRequestPolicy(
     content::BrowserContext* browser_context,
     const url::Origin& origin) {
+#if BUILDFLAG(ENABLE_EXTENSIONS_CORE)
+  // Allow Sumo extensions to access private networks (e.g., localhost).
+  // This enables extension service workers to connect to local servers.
+  if (origin.scheme() == extensions::kExtensionScheme &&
+      sumo::IsAgentExtension(origin.host())) {
+    return LocalNetworkAccessRequestPolicyOverride::kForceAllow;
+  }
+#endif
+
 #if BUILDFLAG(IS_ANDROID)
   if (base::android::device_info::is_automotive()) {
     return content::ContentBrowserClient::
