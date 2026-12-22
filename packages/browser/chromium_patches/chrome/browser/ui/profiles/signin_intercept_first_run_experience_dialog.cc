diff --git a/chrome/browser/ui/profiles/signin_intercept_first_run_experience_dialog.cc b/chrome/browser/ui/profiles/signin_intercept_first_run_experience_dialog.cc
index 1c3faf0a3e3951833b9b761697e12045362f1bf6..818c35bd00e9df88788859fccc3852d85bbfa782 100644
--- a/chrome/browser/ui/profiles/signin_intercept_first_run_experience_dialog.cc
+++ b/chrome/browser/ui/profiles/signin_intercept_first_run_experience_dialog.cc
@@ -46,6 +46,12 @@ void RecordDialogEvent(
   base::UmaHistogramEnumeration("Signin.Intercept.FRE.Event", event);
 }
 
+// Sumo: Google's sync and history promos are skipped (its promotions are
+// removed). A function, not a literal, so the steps after stay reachable code.
+bool SumoGooglePromotionsOff() {
+  return true;
+}
+
 }  // namespace
 
 // Delegate class for the History Sync Optin Helper.
@@ -128,9 +134,7 @@ void SigninInterceptFirstRunExperienceDialog::
   CHECK(profile);
   CHECK(!history_sync_optin_flow_completed_callback->is_null());
 
-  PrefService* local_state = g_browser_process->local_state();
-  if (dialog_->is_forced_intercept_ ||
-      (local_state && !local_state->GetBoolean(prefs::kPromotionsEnabled))) {
+  if (dialog_->is_forced_intercept_ || SumoGooglePromotionsOff()) {
     // Don't show the history sync promo if
     // - the user went through the forced interception, or
     // - promotional tabs, or promotions in general, are disabled by policy.
