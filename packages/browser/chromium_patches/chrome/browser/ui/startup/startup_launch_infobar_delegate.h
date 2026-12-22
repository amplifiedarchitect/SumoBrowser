diff --git a/chrome/browser/ui/startup/startup_launch_infobar_delegate.h b/chrome/browser/ui/startup/startup_launch_infobar_delegate.h
index e58aabd5004a3242a7ca396a8a486f7a78486c3c..8475a0055d4e0e792c9d57561e63a717d52a854c 100644
--- a/chrome/browser/ui/startup/startup_launch_infobar_delegate.h
+++ b/chrome/browser/ui/startup/startup_launch_infobar_delegate.h
@@ -37,7 +37,7 @@ class StartupLaunchInfoBarDelegate : public ConfirmInfoBarDelegate {
  private:
   // ConfirmInfoBarDelegate:
   infobars::InfoBarDelegate::InfoBarIdentifier GetIdentifier() const override;
-  const gfx::VectorIcon& GetVectorIcon() const override;
+  int GetIconId() const override;
   bool ShouldExpire(const NavigationDetails& details) const override;
   std::u16string GetMessageText() const override;
   int GetButtons() const override;
