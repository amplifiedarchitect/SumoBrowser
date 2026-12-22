diff --git a/chrome/browser/resources/settings/people_page/import_data_dialog.html.ts b/chrome/browser/resources/settings/people_page/import_data_dialog.html.ts
index a368f7d22dab9635a5a9eba5b65f0b18ea381227..0c5100b99170532c864e48e3d22a79376ec35cc7 100644
--- a/chrome/browser/resources/settings/people_page/import_data_dialog.html.ts
+++ b/chrome/browser/resources/settings/people_page/import_data_dialog.html.ts
@@ -67,6 +67,16 @@ export function getHtml(this: SettingsImportDataDialogElement) {
             pref-key="import_dialog_autofill_form_data"
             label="$i18n{importAutofillFormData}" no-set-pref>
         </settings-checkbox>
+        <settings-checkbox id="importDialogExtensions"
+            ?hidden="${!this.selected_.extensions}"
+            pref-key="import_dialog_extensions"
+            label="$i18n{importDialogExtensions}" no-set-pref>
+        </settings-checkbox>
+        <settings-checkbox id="importDialogCookies"
+            ?hidden="${!this.selected_.cookies}"
+            pref-key="import_dialog_cookies"
+            label="$i18n{importDialogCookies}" no-set-pref>
+        </settings-checkbox>
       </div>
     </div>
   </div>
