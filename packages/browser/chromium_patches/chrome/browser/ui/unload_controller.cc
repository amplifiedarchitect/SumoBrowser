diff --git a/chrome/browser/ui/unload_controller.cc b/chrome/browser/ui/unload_controller.cc
index e359e9cc62b7ed934bb44b4c7fe7aeec0b799e12..f8fd3b2c9a554288d05da13fe6ed4941deecee09 100644
--- a/chrome/browser/ui/unload_controller.cc
+++ b/chrome/browser/ui/unload_controller.cc
@@ -62,6 +62,13 @@
 #include "chrome/browser/ui/chromeos/locked_state/locked_state_controller.h"
 #endif  // BUILDFLAG(IS_CHROMEOS)
 
+#if !BUILDFLAG(IS_ANDROID)
+#include "chrome/browser/sumo_close_warning/sumo_close_warning.h"
+#include "chrome/browser/ui/sumo_agent_run/sumo_agent_run_guard.h"
+#include "chrome/browser/ui/sumo_close_warning/sumo_close_warning_dialog.h"
+#include "chrome/browser/ui/sumo_link/sumo_link_tray.h"
+#endif
+
 DEFINE_USER_DATA(UnloadController);
 
 namespace {
@@ -116,6 +123,16 @@ bool UnloadController::HandleBeforeClose() {
     return true;
   }
 
+#if !BUILDFLAG(IS_ANDROID)
+  // Sumo: while Sumo Link is on, closing the last window keeps Sumo
+  // running in the system tray; the window is hidden, not closed.
+  if (sumo_link_tray::MaybeKeepInTray(browser_)) {
+    NotifyWindowCloseCancelled(
+        BrowserWindowInterface::ClosingStatus::kDeniedByUser);
+    return false;
+  }
+#endif
+
   // If the user needs to see one or more warnings, hold off closing the
   // browser.
   if (MaybeWarnBeforeClosing(base::BindOnce(
@@ -131,6 +148,11 @@ bool UnloadController::HandleBeforeClose() {
   if (close_status == BrowserWindowInterface::ClosingStatus::kPermitted) {
     on_close_confirmed_.Reset();
     TransitionTo(State::kUnloadCompleted);
+#if !BUILDFLAG(IS_ANDROID)
+    // Sumo: an Incognito or Tor window, or one whose last tab closed, closes;
+    // if it was the last window and Sumo Link is on, Sumo stays in the tray.
+    sumo_link_tray::OnWindowClosing(browser_);
+#endif
     return true;
   }
 
@@ -226,6 +248,12 @@ UnloadController::UnloadController(BrowserWindowInterface* browser)
       scoped_unowned_user_data_(browser->GetUnownedUserDataHost(), *this),
       web_contents_collection_(this) {
   browser_->tab_strip_model()->AddObserver(this);
+#if !BUILDFLAG(IS_ANDROID)
+  // Sumo: closing a tab an assistant run is attached to asks
+  // first. (Chromium's actor adds its handler only to a window with none; it
+  // is off in Sumo.)
+  AddTabUnloadHandler(sumo_agent_run::CreateUnloadHandler());
+#endif
 }
 
 void UnloadController::AddTabUnloadHandler(
@@ -610,6 +638,8 @@ UnloadController::GetTabsNeedingBeforeUnloadFired() const {
 }
 
 void UnloadController::CancelWindowClose() {
+  // Sumo: the next close asks again.
+  sumo_close_warning_state_ = SumoCloseWarningState::kNotAsked;
   // Note that this method may be called if closing was canceled in a number of
   // different ways, so is_attempting_to_close_browser() may be false. In that
   // case some of this code might not have an effect, but it's still useful to,
@@ -1059,6 +1089,39 @@ UnloadController::MaybeWarnBeforeClosing(
   // `CanCloseWithInProgressDownloads()` may trigger a modal dialog.
   bool can_close_with_downloads = CanCloseWithInProgressDownloads();
   if (can_close_with_downloads) {
+#if !BUILDFLAG(IS_ANDROID)
+    // Sumo: a window with several tabs asks "Close all N tabs?"
+    // before the person closes it. Asked once per close, and not after the
+    // downloads question was answered "close" (one question is enough).
+    if (sumo_close_warning_state_ != SumoCloseWarningState::kClose &&
+        cancel_download_confirmation_state_ !=
+            CancelDownloadConfirmationState::kResponseReceived) {
+      if (sumo_close_warning::ShouldAsk(browser_)) {
+        if (sumo_close_warning_state_ == SumoCloseWarningState::kAsking) {
+          return WarnBeforeClosingResult::kDoNotClose;  // The question is up.
+        }
+        sumo_close_warning_state_ = SumoCloseWarningState::kAsking;
+        warn_before_closing_callback_ = std::move(warn_callback);
+        sumo_close_warning::Ask(
+            browser_,
+            base::BindOnce(&UnloadController::SumoCloseWarningResponse,
+                           weak_factory_.GetWeakPtr()));
+        return WarnBeforeClosingResult::kDoNotClose;
+      }
+      if (sumo_close_warning_state_ == SumoCloseWarningState::kAsking) {
+        // Quitting the app (or a program's close) while the question is up:
+        // the window closes and the question's answer no longer matters.
+        warn_before_closing_callback_.Reset();
+        sumo_close_warning_state_ = SumoCloseWarningState::kClose;
+      }
+      if (sumo_close_warning::ScopedSkip::IsActive()) {
+        // A program's close (the assistant, the agents): the rest of this
+        // close (beforeunload handlers, then the tabs closing one by one)
+        // runs later, outside the skip, and must not ask either.
+        sumo_close_warning_state_ = SumoCloseWarningState::kClose;
+      }
+    }
+#endif
     return WarnBeforeClosingResult::kOkToClose;
   }
 
@@ -1188,6 +1251,16 @@ void UnloadController::InProgressDownloadResponse(bool cancel_downloads) {
   chrome::ShowDownloads(browser_);
 }
 
+void UnloadController::SumoCloseWarningResponse(bool close) {
+  sumo_close_warning_state_ = close ? SumoCloseWarningState::kClose
+                                    : SumoCloseWarningState::kNotAsked;
+  if (warn_before_closing_callback_) {
+    std::move(warn_before_closing_callback_)
+        .Run(close ? WarnBeforeClosingResult::kOkToClose
+                   : WarnBeforeClosingResult::kDoNotClose);
+  }
+}
+
 void UnloadController::FinishWarnBeforeClosing(WarnBeforeClosingResult result) {
   switch (result) {
     case WarnBeforeClosingResult::kOkToClose:
