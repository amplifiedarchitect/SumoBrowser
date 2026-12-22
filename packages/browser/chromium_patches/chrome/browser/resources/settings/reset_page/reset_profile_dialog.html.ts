diff --git a/chrome/browser/resources/settings/reset_page/reset_profile_dialog.html.ts b/chrome/browser/resources/settings/reset_page/reset_profile_dialog.html.ts
index aaf0841b91ba730aee61456a9d51c2d7b7ecd8a5..2d739d6c95d1500bbb9a8bb688c95c38742aab65 100644
--- a/chrome/browser/resources/settings/reset_page/reset_profile_dialog.html.ts
+++ b/chrome/browser/resources/settings/reset_page/reset_profile_dialog.html.ts
@@ -21,7 +21,7 @@ export function getHtml(this: SettingsResetProfileDialogElement) {
       $i18n{resetDialogLearnMore}
     </a>
     ${this.settingsRefresh2026Enabled_ ? html`
-      <cr-checkbox id="sendSettings" checked>
+      <cr-checkbox id="sendSettings">
         $i18nRaw{resetPageFeedback}
       </cr-checkbox>
     ` : ''}
@@ -40,7 +40,7 @@ export function getHtml(this: SettingsResetProfileDialogElement) {
   </div>
   ${!this.settingsRefresh2026Enabled_ ? html`
     <div slot="footer">
-      <cr-checkbox id="sendSettings" checked>
+      <cr-checkbox id="sendSettings">
         $i18nRaw{resetPageFeedback}
       </cr-checkbox>
     </div>
