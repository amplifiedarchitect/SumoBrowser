diff --git a/chrome/browser/ui/views/profiles/first_run_flow_controller.h b/chrome/browser/ui/views/profiles/first_run_flow_controller.h
index 104958462818c13ec65a0cb34e2f157a000f8b83..dbdc4610db158f6da14d4cc83aadac29d91eeabc 100644
--- a/chrome/browser/ui/views/profiles/first_run_flow_controller.h
+++ b/chrome/browser/ui/views/profiles/first_run_flow_controller.h
@@ -116,6 +116,9 @@ class FirstRunFlowController : public ProfileManagementFlowControllerImpl {
 
   void HandleIntroSigninChoice(IntroChoice choice);
 
+  // Invoked after the onboarding WebUI observes native extension readiness.
+  void HandleSumoOnboardingComplete();
+
   void StartBrowsing();
 
   // Run the `finish_flow_callback_` if it's not empty.
