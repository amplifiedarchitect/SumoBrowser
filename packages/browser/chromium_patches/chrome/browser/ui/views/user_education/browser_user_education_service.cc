diff --git a/chrome/browser/ui/views/user_education/browser_user_education_service.cc b/chrome/browser/ui/views/user_education/browser_user_education_service.cc
index bd7b7bc35ec11e8231135adea4c0045d77d1b6b8..28c01915ca7e8a89347a7fab5d536cce4328b7a4 100644
--- a/chrome/browser/ui/views/user_education/browser_user_education_service.cc
+++ b/chrome/browser/ui/views/user_education/browser_user_education_service.cc
@@ -3063,9 +3063,6 @@ CreateUserEducationResources(UserEducationService& user_education_service) {
 }
 
 bool DoesEnterprisePolicyBlockPromotions() {
-  PrefService* local_state = g_browser_process->local_state();
-  if (local_state && !local_state->GetBoolean(prefs::kPromotionsEnabled)) {
-    return true;
-  }
-  return false;
+  // Sumo: Google's promotions are removed.
+  return true;
 }
