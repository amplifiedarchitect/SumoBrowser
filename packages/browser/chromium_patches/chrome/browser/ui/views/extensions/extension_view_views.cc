diff --git a/chrome/browser/ui/views/extensions/extension_view_views.cc b/chrome/browser/ui/views/extensions/extension_view_views.cc
index 69a4eb912c42e670f30c68a04d24987b459fd8a8..95f027f6b11ac55ed2c22b50cdf9e4af2527c8d7 100644
--- a/chrome/browser/ui/views/extensions/extension_view_views.cc
+++ b/chrome/browser/ui/views/extensions/extension_view_views.cc
@@ -6,6 +6,7 @@
 
 #include "base/functional/bind.h"
 #include "build/build_config.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
 #include "chrome/browser/extensions/extension_view_host.h"
 #include "chrome/browser/profiles/profile.h"
 #include "chrome/browser/ui/views/extensions/extension_popup.h"
@@ -136,6 +137,14 @@ void ExtensionViewViews::OnLoaded() {
 
   SetVisible(true);
   ResizeDueToAutoResize(web_contents(), pending_preferred_size_);
+
+  // Sumo: Auto-focus side panel after loading. RequestFocus() in
+  // PopulateSidePanel() fires before the RWHV exists, so re-request here.
+  if (host_->extension_host_type() ==
+          extensions::mojom::ViewType::kExtensionSidePanel &&
+      sumo::IsAgentExtension(host_->extension_id())) {
+    RequestFocus();
+  }
 }
 
 ui::Cursor ExtensionViewViews::GetCursor(const ui::MouseEvent& event) {
