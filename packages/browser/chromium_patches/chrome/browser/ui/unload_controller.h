diff --git a/chrome/browser/ui/unload_controller.h b/chrome/browser/ui/unload_controller.h
index 1f1824fe1bf9fc327fe7009fd8ac468e24be15a0..3e8fb382ecd106ca9241183e90458b1679590613 100644
--- a/chrome/browser/ui/unload_controller.h
+++ b/chrome/browser/ui/unload_controller.h
@@ -293,6 +293,9 @@ class UnloadController : public WebContentsCollection::Observer,
   // downloads running.
   void InProgressDownloadResponse(bool cancel_downloads);
 
+  // Sumo: the answer to "Close all N tabs?" (sumo_close_warning): true closes.
+  void SumoCloseWarningResponse(bool close);
+
  private:
   void RenderProcessGone(content::WebContents* web_contents,
                          base::TerminationStatus status) override;
@@ -447,6 +450,12 @@ class UnloadController : public WebContentsCollection::Observer,
   CancelDownloadConfirmationState cancel_download_confirmation_state_ =
       CancelDownloadConfirmationState::kNotPrompted;
 
+  // Sumo: where this close stands with "Close all N tabs?". kClose lets the
+  // close that follows the answer through; a cancelled close starts over.
+  enum class SumoCloseWarningState { kNotAsked, kAsking, kClose };
+  SumoCloseWarningState sumo_close_warning_state_ =
+      SumoCloseWarningState::kNotAsked;
+
   WarnBeforeClosingCallback warn_before_closing_callback_;
 
   using BrowserDidCloseCallbackList =
