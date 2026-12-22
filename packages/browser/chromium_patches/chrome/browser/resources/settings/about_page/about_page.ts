diff --git a/chrome/browser/resources/settings/about_page/about_page.ts b/chrome/browser/resources/settings/about_page/about_page.ts
index 528bbe93162a184ebd81a645e539edf0937a5548..53aa8edc4fcc7302030d2967fabed0498afb3548 100644
--- a/chrome/browser/resources/settings/about_page/about_page.ts
+++ b/chrome/browser/resources/settings/about_page/about_page.ts
@@ -15,6 +15,9 @@ import 'chrome://resources/cr_elements/cr_button/cr_button.js';
 import 'chrome://resources/cr_elements/cr_icon_button/cr_icon_button.js';
 import 'chrome://resources/cr_elements/cr_icon/cr_icon.js';
 import 'chrome://resources/cr_elements/cr_link_row/cr_link_row.js';
+// <if expr="is_win">
+import 'chrome://resources/cr_elements/cr_progress/cr_progress.js';
+// </if>
 import 'chrome://resources/cr_elements/icons.html.js';
 
 import {PrefServiceObserverMixinLit} from '/shared/settings/prefs2/pref_service_observer_mixin_lit.js';
@@ -90,6 +93,9 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
       showUpdateStatus_: {type: Boolean},
       showButtonContainer_: {type: Boolean},
       showRelaunch_: {type: Boolean},
+      // <if expr="is_win">
+      updateButton_: {type: String},
+      // </if>
       // </if>
 
       settingsRefresh2026Enabled_: {type: Boolean},
@@ -127,6 +133,10 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
   protected accessor showUpdateStatus_: boolean = false;
   protected accessor showButtonContainer_: boolean = false;
   protected accessor showRelaunch_: boolean = false;
+  // <if expr="is_win">
+  // Sumo: "Update now" or "Try again"; empty hides the button.
+  protected accessor updateButton_: string = '';
+  // </if>
   // </if>
 
   protected accessor settingsRefresh2026Enabled_: boolean =
@@ -172,6 +182,12 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
 
     if (changedPrivateProperties.has('currentUpdateStatusEvent_')) {
       this.showRelaunch_ = this.checkStatus_(UpdateStatus.NEARLY_UPDATED);
+      // <if expr="is_win">
+      this.updateButton_ =
+          this.checkStatus_(UpdateStatus.NEED_PERMISSION_TO_UPDATE) ?
+          'Update now' :
+          this.checkStatus_(UpdateStatus.FAILED) ? 'Try again' : '';
+      // </if>
     }
 
     if (changedPrivateProperties.has('showRelaunch_')) {
@@ -179,6 +195,12 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
       // container displays an unwanted border (see separator class).
       this.showButtonContainer_ = this.showRelaunch_;
     }
+    // <if expr="is_win">
+    if (changedPrivateProperties.has('showRelaunch_') ||
+        changedPrivateProperties.has('updateButton_')) {
+      this.showButtonContainer_ = this.showRelaunch_ || !!this.updateButton_;
+    }
+    // </if>
   }
   // </if>
 
@@ -234,7 +256,7 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
   // </if>
 
   protected onHelpClick_() {
-    this.aboutBrowserProxy_.openHelpPage();
+    window.open('https://amplifiedarchitect.com/sumo');
   }
 
   // <if expr="not is_chromeos">
@@ -242,6 +264,30 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
     this.performRestart(RestartType.RELAUNCH);
   }
 
+  // <if expr="is_win">
+  protected onUpdateButtonClick_() {
+    this.aboutBrowserProxy_.installUpdate();
+  }
+
+  protected getUpdateProgress_(): number {
+    return this.currentUpdateStatusEvent_!.progress || 0;
+  }
+
+  protected shouldShowProgress_(): boolean {
+    return this.checkStatus_(UpdateStatus.UPDATING);
+  }
+
+  // The words of Sumo's own updater (sumo_update::BrowserUpdater).
+  private getSumoUpdateMessage_(): string {
+    const event = this.currentUpdateStatusEvent_!;
+    if (event.status === UpdateStatus.NEED_PERMISSION_TO_UPDATE) {
+      const megabytes = Math.max(1, Math.round(Number(event.size) / 1e6));
+      return `Sumo ${event.version} is available (${megabytes} MB)`;
+    }
+    return event.message || `Downloading the update: ${event.progress}%`;
+  }
+  // </if>
+
   private updateShowUpdateStatus_() {
     if (this.obsoleteSystemInfo_.endOfLine) {
       this.showUpdateStatus_ = false;
@@ -251,19 +297,24 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
         this.currentUpdateStatusEvent_!.status !== UpdateStatus.DISABLED;
   }
 
-  protected shouldShowLearnMoreLink_(): boolean {
-    return this.currentUpdateStatusEvent_!.status === UpdateStatus.FAILED;
-  }
 
   protected getUpdateStatusMessage_(): TrustedHTML {
     switch (this.currentUpdateStatusEvent_!.status) {
+      // <if expr="is_win">
+      case UpdateStatus.NEED_PERMISSION_TO_UPDATE:
+      case UpdateStatus.UPDATING:
+        return sanitizeInnerHtml(this.getSumoUpdateMessage_());
+      // </if>
       case UpdateStatus.CHECKING:
+      // <if expr="not is_win">
       case UpdateStatus.NEED_PERMISSION_TO_UPDATE:
+      // </if>
         return this.i18nAdvanced('aboutUpgradeCheckStarted');
       case UpdateStatus.NEARLY_UPDATED:
         return this.i18nAdvanced('aboutUpgradeRelaunch');
       case UpdateStatus.UPDATED:
         return this.i18nAdvanced('aboutUpgradeUpToDate');
+      // <if expr="not is_win">
       case UpdateStatus.UPDATING:
         assert(typeof this.currentUpdateStatusEvent_!.progress === 'number');
         const progressPercent = this.currentUpdateStatusEvent_!.progress + '%';
@@ -279,6 +330,7 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
           });
         }
         return this.i18nAdvanced('aboutUpgradeUpdating');
+      // </if>
       case UpdateStatus.DISABLED:
       case UpdateStatus.DISABLED_BY_ADMIN:
       case UpdateStatus.FAILED:
@@ -365,21 +417,6 @@ export class SettingsAboutPageElement extends SettingsAboutPageElementBase
     window.location.href = loadTimeData.getString('managementPageUrl');
   }
 
-  protected onProductLogoClick_(event: PointerEvent) {
-    // Cast currentTarget to HTMLElement so TypeScript knows it can be animated
-    const logo = event.currentTarget as HTMLElement;
-
-    if (logo) {
-      logo.animate(
-          {
-            transform: ['none', 'rotate(-10turn)'],
-          },
-          {
-            duration: 500,
-            easing: 'cubic-bezier(1, 0, 0, 1)',
-          });
-    }
-  }
 
   // <if expr="_google_chrome">
   protected shouldShowReportIssue_(): boolean {
