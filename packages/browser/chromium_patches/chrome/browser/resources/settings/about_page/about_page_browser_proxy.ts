diff --git a/chrome/browser/resources/settings/about_page/about_page_browser_proxy.ts b/chrome/browser/resources/settings/about_page/about_page_browser_proxy.ts
index 10bea4664af533ce109211c0ce8ec71f1fbc6ae2..0a36534aaee84d22f687d45b2cf07b0f8b490374 100644
--- a/chrome/browser/resources/settings/about_page/about_page_browser_proxy.ts
+++ b/chrome/browser/resources/settings/about_page/about_page_browser_proxy.ts
@@ -59,6 +59,13 @@ export interface AboutPageBrowserProxy {
   /** Opens the help page. */
   openHelpPage(): void;
 
+  // <if expr="is_win">
+  /**
+   * Downloads and installs the update that is on offer.
+   */
+  installUpdate(): void;
+  // </if>
+
   // <if expr="_google_chrome">
   /**
    * Opens the feedback dialog.
@@ -90,6 +97,12 @@ export class AboutPageBrowserProxyImpl implements AboutPageBrowserProxy {
   }
   // </if>
 
+  // <if expr="is_win">
+  installUpdate() {
+    chrome.send('sumoInstallUpdate');
+  }
+  // </if>
+
   openHelpPage() {
     chrome.send('openHelpPage');
   }
