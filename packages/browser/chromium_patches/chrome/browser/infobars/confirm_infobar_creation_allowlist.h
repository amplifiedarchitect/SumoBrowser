diff --git a/chrome/browser/infobars/confirm_infobar_creation_allowlist.h b/chrome/browser/infobars/confirm_infobar_creation_allowlist.h
index 045ea12b40baef38e3c61ebf3af6dc5cfa9ed270..4b5a35b942cd009fe630161d63eab529844ca88a 100644
--- a/chrome/browser/infobars/confirm_infobar_creation_allowlist.h
+++ b/chrome/browser/infobars/confirm_infobar_creation_allowlist.h
@@ -108,6 +108,12 @@ class ConfirmInfoBarCreationAllowlist {
   // For the centralized framework and permanent architectural exceptions.
   static PassKey GetPassKey() { return PassKey(); }
 
+  // Sumo's infobars (the DRM notice, the extension API's message, the agent's
+  // install notice): legacy creation until they move to InfoBarSpec.
+ public:
+  static PassKey GetPassKeyForSumo() { return PassKey(); }
+
+ private:
   // For legacy callers in the burndown list pending migration/cleanup.
   // TODO(https://crbug.com/567121669): Remove once the burndown lists above are
   // empty.
