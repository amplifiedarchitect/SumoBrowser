diff --git a/chrome/browser/chrome_browser_interface_binders.cc b/chrome/browser/chrome_browser_interface_binders.cc
index 9ed7c7c67ece3b6b1029dd8c837d8792abce1e78..49be074d00279d4ae5a4502248804c85388b8242 100644
--- a/chrome/browser/chrome_browser_interface_binders.cc
+++ b/chrome/browser/chrome_browser_interface_binders.cc
@@ -33,6 +33,8 @@
 #include "chrome/browser/signin/identity_manager_factory.h"
 #include "chrome/browser/speech/on_device_speech_recognition_impl.h"
 #include "chrome/browser/ssl/chrome_security_state_util.h"
+#include "chrome/browser/sumo_privacy/sumo_drm_notice.h"
+#include "chrome/browser/sumo_shields/sumo_cosmetic_filters_host.h"
 #include "chrome/browser/translate/translate_frame_binder.h"
 #include "chrome/browser/ui/search_engines/search_engine_tab_helper.h"
 #include "chrome/common/buildflags.h"
@@ -536,6 +538,15 @@ void PopulateChromeFrameBinders(
   }
   map->Add<image_annotation::mojom::Annotator>(&BindImageAnnotator);
 
+  // Sumo Shields: renderer asks the browser (which owns the adblock engine) for
+  // cosmetic/scriptlet resources to inject at document start (e.g. YouTube ads).
+  map->Add<sumo_shields::mojom::SumoCosmeticFilters>(
+      &sumo_shields::SumoCosmeticFiltersHost::Bind);
+
+  // Sumo: a page asked for Widevine while Google component updates are off.
+  map->Add<sumo_privacy::mojom::SumoDrmNotice>(
+      &sumo_privacy::SumoDrmNoticeHost::Bind);
+
   map->Add<blink::mojom::ScriptToolHost>(
       &actor::ActorScriptToolReceiver::Create);
 
