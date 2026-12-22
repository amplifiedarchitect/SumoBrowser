diff --git a/chrome/browser/ui/views/session_restore_infobar/session_restore_infobar_delegate.h b/chrome/browser/ui/views/session_restore_infobar/session_restore_infobar_delegate.h
index 9acd04f73c998cc1c315d817661b95fe6952cbe0..6b4d08ed8e6c281b3c8e06618e92f6e51483be8c 100644
--- a/chrome/browser/ui/views/session_restore_infobar/session_restore_infobar_delegate.h
+++ b/chrome/browser/ui/views/session_restore_infobar/session_restore_infobar_delegate.h
@@ -44,7 +44,7 @@ class SessionRestoreInfoBarDelegate : public ConfirmInfoBarDelegate {
 
   // ConfirmInfoBarDelegate:
   infobars::InfoBarDelegate::InfoBarIdentifier GetIdentifier() const override;
-  const gfx::VectorIcon& GetVectorIcon() const override;
+  int GetIconId() const override;
   bool ShouldExpire(const NavigationDetails& details) const override;
   std::u16string GetMessageText() const override;
   std::u16string GetLinkText() const override;
