diff --git a/chrome/browser/ui/toasts/toast_controller.h b/chrome/browser/ui/toasts/toast_controller.h
index be962bdd086d3aafea6bbdb26dcadc7829a82cd4..9a545e55368aa2a143084b954391e4e2df695e71 100644
--- a/chrome/browser/ui/toasts/toast_controller.h
+++ b/chrome/browser/ui/toasts/toast_controller.h
@@ -16,6 +16,7 @@
 #include "base/functional/callback_helpers.h"
 #include "base/memory/raw_ptr.h"
 #include "base/scoped_observation.h"
+#include "base/time/time.h"
 #include "base/timer/timer.h"
 #include "base/values.h"
 #include "chrome/browser/ui/omnibox/omnibox_tab_helper.h"
@@ -67,6 +68,9 @@ struct ToastParams {
   std::vector<std::u16string> action_button_string_replacement_params;
   std::optional<int> body_string_cardinality_param;
   std::optional<std::u16string> body_string_override;
+  // Overrides the auto-dismiss timeout. When unset, the controller falls back
+  // to the default (or with-action) timeout.
+  std::optional<base::TimeDelta> timeout_override;
   std::optional<ui::ImageModel> image_override;
   std::unique_ptr<ui::MenuModel> menu_model;
   base::ScopedClosureRunner toast_close_callback;
