diff --git a/chrome/browser/ui/desktop_to_mobile_promos/ios_promo_controller.cc b/chrome/browser/ui/desktop_to_mobile_promos/ios_promo_controller.cc
index ec3c85d0c410bf0c1e0e66ab4acd68357331e194..324085a950c8778076ede9b6ce783bc3ba708ae3 100644
--- a/chrome/browser/ui/desktop_to_mobile_promos/ios_promo_controller.cc
+++ b/chrome/browser/ui/desktop_to_mobile_promos/ios_promo_controller.cc
@@ -7,6 +7,7 @@
 #include "base/functional/bind.h"
 #include "base/task/single_thread_task_runner.h"
 #include "chrome/browser/browser_process.h"
+#include "chrome/browser/desktop_to_mobile_promos/promos_pref_names.h"
 #include "chrome/browser/desktop_to_mobile_promos/promos_utils.h"
 #include "chrome/browser/profiles/profile.h"
 #include "chrome/browser/ui/browser_window.h"
@@ -78,10 +79,10 @@ IOSPromoController* IOSPromoController::From(
 }
 
 bool IOSPromoController::CanShowIOSPromo(PromoType promo_type) {
-  // TODO(crbug.com/485862381): Remove once check is integrated with user
-  // education system.
-  PrefService* local_state = g_browser_process->local_state();
-  if (local_state && !local_state->GetBoolean(prefs::kPromotionsEnabled)) {
+  // Sumo: only the bubble's own profile switch counts (off by default); Google's
+  // promotions switch is removed.
+  if (!browser_->GetProfile()->GetPrefs()->GetBoolean(
+          promos_prefs::kSumoMobilePromoEnabled)) {
     return false;
   }
 
