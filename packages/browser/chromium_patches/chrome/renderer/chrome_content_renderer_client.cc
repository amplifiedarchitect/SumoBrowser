diff --git a/chrome/renderer/chrome_content_renderer_client.cc b/chrome/renderer/chrome_content_renderer_client.cc
index 47833d707e822dc4f0f13dbbc77cc4a93f9458f7..60907de007bae4d746a2de2e6dde1ae72dfce0f4 100644
--- a/chrome/renderer/chrome_content_renderer_client.cc
+++ b/chrome/renderer/chrome_content_renderer_client.cc
@@ -63,6 +63,8 @@
 #include "chrome/renderer/media/flash_embed_rewrite.h"
 #include "chrome/renderer/media/webrtc_logging_agent_impl.h"
 #include "chrome/renderer/net/net_error_helper.h"
+#include "chrome/renderer/sumo_privacy/sumo_drm_notice_watcher.h"
+#include "chrome/renderer/sumo_shields/sumo_cosmetic_render_frame_observer.h"
 #include "chrome/renderer/plugins/non_loadable_plugin_placeholder.h"
 #include "chrome/renderer/plugins/pdf_plugin_placeholder.h"
 #include "chrome/renderer/process_state.h"
@@ -767,6 +769,12 @@ void ChromeContentRendererClient::RenderFrameCreated(
   new web_distiller::DistillerJsRenderFrameObserver(
       render_frame, ISOLATED_WORLD_ID_CHROME_INTERNAL);
 
+  // Sumo Shields cosmetic/scriptlet filtering: injects ad-blocking scriptlets
+  // (e.g. the YouTube pre-roll pruners) into the page's main world at document
+  // start. Driven from RunScriptsAtDocumentStart() below.
+  new sumo_shields::SumoCosmeticRenderFrameObserver(
+      render_frame, ISOLATED_WORLD_ID_SUMO_SHIELDS);
+
   if (web_distiller::ShouldStartDistillabilityService()) {
     // Create DistillabilityAgent to send distillability updates to
     // DistillabilityDriver in the browser process.
@@ -1511,7 +1519,11 @@ ChromeContentRendererClient::GetSupportedKeySystems(
     content::RenderFrame* render_frame,
     media::GetSupportedKeySystemsCB cb) {
 #if BUILDFLAG(ENABLE_LIBRARY_CDMS) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
-  return GetChromeKeySystems(render_frame, std::move(cb));
+  // Sumo: no Widevine while Google component updates are off; tell the browser
+  // so the tab can say why the video does not play.
+  return GetChromeKeySystems(
+      render_frame,
+      sumo_privacy::WatchForMissingWidevine(render_frame, std::move(cb)));
 #else
   std::move(cb).Run({});
   return nullptr;
@@ -1543,6 +1555,13 @@ ChromeContentRendererClient::CreateSpeechRecognitionClient(
 
 void ChromeContentRendererClient::RunScriptsAtDocumentStart(
     content::RenderFrame* render_frame) {
+  // Inject Sumo Shields scriptlets first, before any extension/page script, so
+  // ad pruners run before the page reads its ad config (e.g. YouTube).
+  if (auto* sumo_observer =
+          sumo_shields::SumoCosmeticRenderFrameObserver::Get(render_frame)) {
+    sumo_observer->RunScriptsAtDocumentStart();
+  }
+
 #if BUILDFLAG(ENABLE_EXTENSIONS_CORE)
   extensions::ExtensionsRendererClient::Get()->RunScriptsAtDocumentStart(
       render_frame);
