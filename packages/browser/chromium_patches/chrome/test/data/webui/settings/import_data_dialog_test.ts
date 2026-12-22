diff --git a/chrome/test/data/webui/settings/import_data_dialog_test.ts b/chrome/test/data/webui/settings/import_data_dialog_test.ts
index 6682602ff88dbd6afad53bb518837f0412ff4e50..ea29c71b1413fbb4a97eb423affa28070949495d 100644
--- a/chrome/test/data/webui/settings/import_data_dialog_test.ts
+++ b/chrome/test/data/webui/settings/import_data_dialog_test.ts
@@ -49,6 +49,8 @@ suite('ImportDataDialog', function() {
   const browserProfiles: BrowserProfile[] = [
     {
       autofillFormData: true,
+      cookies: false,
+      extensions: false,
       favorites: true,
       history: true,
       index: 0,
@@ -59,6 +61,8 @@ suite('ImportDataDialog', function() {
     },
     {
       autofillFormData: true,
+      cookies: false,
+      extensions: false,
       favorites: true,
       history: false,  // Emulate unsupported import option
       index: 1,
@@ -69,6 +73,8 @@ suite('ImportDataDialog', function() {
     },
     {
       autofillFormData: false,
+      cookies: false,
+      extensions: false,
       favorites: true,
       history: false,
       index: 2,
