diff --git a/chrome/browser/ui/views/new_tab_footer/footer_controller.cc b/chrome/browser/ui/views/new_tab_footer/footer_controller.cc
index 542e8844fdde90fc59a534514c4f719df167f5ec..1c6f2571dd99280f7c5d4053c1873c5cd6fba05c 100644
--- a/chrome/browser/ui/views/new_tab_footer/footer_controller.cc
+++ b/chrome/browser/ui/views/new_tab_footer/footer_controller.cc
@@ -215,14 +215,7 @@ bool NewTabFooterController::ContentsViewFooterCotroller::
 
 bool NewTabFooterController::ContentsViewFooterCotroller::
     ShouldShowExtensionFooter(const GURL& url) {
-  if (ShouldSkipForErrorPage()) {
-    return false;
-  }
-
-  return ntp_footer::IsExtensionNtp(url, owner_->profile_) &&
-         owner_->profile_->GetPrefs()->GetBoolean(
-             prefs::kNTPFooterExtensionAttributionEnabled) &&
-         owner_->profile_->GetPrefs()->GetBoolean(prefs::kNtpFooterVisible);
+  return false;
 }
 
 void NewTabFooterController::UpdateFooterVisibilities(bool log_on_load_metric) {
