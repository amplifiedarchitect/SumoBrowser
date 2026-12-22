diff --git a/chrome/browser/ui/views/relaunch_notification/relaunch_notification_controller.cc b/chrome/browser/ui/views/relaunch_notification/relaunch_notification_controller.cc
index 8e467fb9a3c34b61f48adbe7c6b9e3e7a1e841ff..75b84aa538b8548016d4319a496b1937529cecea 100644
--- a/chrome/browser/ui/views/relaunch_notification/relaunch_notification_controller.cc
+++ b/chrome/browser/ui/views/relaunch_notification/relaunch_notification_controller.cc
@@ -114,11 +114,9 @@ void RelaunchNotificationController::OnUpgradeRecommended() {
 
   switch (current_level) {
     case UpgradeDetector::UPGRADE_ANNOYANCE_NONE:
-    case UpgradeDetector::UPGRADE_ANNOYANCE_VERY_LOW:
-      // While it's unexpected that the level could move back down, it's not a
-      // challenge to do the right thing.
       CloseRelaunchNotification();
       break;
+    case UpgradeDetector::UPGRADE_ANNOYANCE_VERY_LOW:
     case UpgradeDetector::UPGRADE_ANNOYANCE_LOW:
     case UpgradeDetector::UPGRADE_ANNOYANCE_ELEVATED:
     case UpgradeDetector::UPGRADE_ANNOYANCE_GRACE:
