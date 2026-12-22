diff --git a/chrome/browser/resources/settings/people_page/import_data_dialog.ts b/chrome/browser/resources/settings/people_page/import_data_dialog.ts
index 515cea435e5c09065f4be554b1627d7be243f58f..0eec6126fed346abdfec05389f4e0052f53254ae 100644
--- a/chrome/browser/resources/settings/people_page/import_data_dialog.ts
+++ b/chrome/browser/resources/settings/people_page/import_data_dialog.ts
@@ -78,6 +78,8 @@ export class SettingsImportDataDialogElement extends
     passwords: false,
     search: false,
     autofillFormData: false,
+    extensions: false,
+    cookies: false,
   };
   private accessor noImportDataTypeSelected_: boolean = false;
   private accessor importStatus_: ImportDataStatus = ImportDataStatus.INITIAL;
