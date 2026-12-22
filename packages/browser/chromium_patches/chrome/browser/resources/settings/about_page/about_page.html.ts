diff --git a/chrome/browser/resources/settings/about_page/about_page.html.ts b/chrome/browser/resources/settings/about_page/about_page.html.ts
index f8ea05e788f4ee22b5eee78c21dd680d28c977bd..25b6c5aa07e0b80ab4922a4d921b8508eb590ccd 100644
--- a/chrome/browser/resources/settings/about_page/about_page.html.ts
+++ b/chrome/browser/resources/settings/about_page/about_page.html.ts
@@ -17,7 +17,7 @@ export function getHtml(this: SettingsAboutPageElement) {
 <settings-section page-title="$i18n{aboutPageTitle}">
   ${!this.settingsRefresh2026Enabled_ ? html`
     <div class="cr-row two-line first">
-      <img id="productLogo" @click="${this.onProductLogoClick_}"
+      <img id="productLogo"
           srcset="chrome://theme/current-channel-logo@1x 1x,
                 chrome://theme/current-channel-logo@2x 2x"
           alt="$i18n{aboutProductLogoAlt}" role="presentation">
@@ -44,7 +44,7 @@ export function getHtml(this: SettingsAboutPageElement) {
     `}
 </if>
     ${this.settingsRefresh2026Enabled_ ? html`
-      <img id="productLogo" @click="${this.onProductLogoClick_}"
+      <img id="productLogo"
           srcset="chrome://theme/current-channel-logo@1x 1x,
                 chrome://theme/current-channel-logo@2x 2x"
           alt="$i18n{aboutProductLogoAlt}" role="presentation"
@@ -57,12 +57,11 @@ export function getHtml(this: SettingsAboutPageElement) {
         <div role="alert" aria-live="polite"
             .innerHTML="${this.getUpdateStatusMessage_()}">
         </div>
-        <a class="secondary" ?hidden="${!this.shouldShowLearnMoreLink_()}"
-            target="_blank"
-            href="https://support.google.com/chrome?p=update_error"
-            aria-label="$i18nPolymer{aboutLearnMoreUpdatingErrors}">
-          $i18n{learnMore}
-        </a>
+<if expr="is_win">
+        <cr-progress id="updateProgress" .value="${this.getUpdateProgress_()}"
+            ?hidden="${!this.shouldShowProgress_()}">
+        </cr-progress>
+</if>
       </div>
       <span id="deprecationWarning" class="heading"
           ?hidden="${!this.obsoleteSystemInfo_.obsolete}">
@@ -74,6 +73,7 @@ export function getHtml(this: SettingsAboutPageElement) {
         </a>
       </span>
 </if>
+      <div class="secondary">Sumo - $i18n{aboutSumoVersion}</div>
       <div class="secondary">$i18n{aboutBrowserVersion}</div>
     </div>
 <if expr="not is_chromeos">
@@ -83,6 +83,13 @@ export function getHtml(this: SettingsAboutPageElement) {
           @click="${this.onRelaunchClick_}">
         $i18n{aboutRelaunch}
       </cr-button>
+<if expr="is_win">
+      <cr-button id="updateNow" class="action-button"
+          ?hidden="${!this.updateButton_}"
+          @click="${this.onUpdateButtonClick_}">
+        ${this.updateButton_}
+      </cr-button>
+</if>
     </span>
 </if>
   </div>
@@ -98,9 +105,6 @@ ${this.settingsRefresh2026Enabled_ ? html`
 <settings-section>
   <div class="info-sections">
     <div class="info-section">
-      <div id="footerProductTitle" class="heading">
-        $i18n{aboutProductTitle}
-      </div>
       <div class="secondary">$i18n{aboutProductCopyright}</div>
     </div>
 
