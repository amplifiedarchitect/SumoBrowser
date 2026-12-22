diff --git a/chrome/browser/flag_descriptions.h b/chrome/browser/flag_descriptions.h
index 136e39dba64fb52fa665fd570d86f57eb1998e53..ae8bfb84285930dfc209eca3452913e718343f35 100644
--- a/chrome/browser/flag_descriptions.h
+++ b/chrome/browser/flag_descriptions.h
@@ -347,6 +347,18 @@ inline constexpr char kBlockingFocusWithoutUserActivationDescription[] =
     "(element.focus(), window.focus(), autofocus) from iframes unless "
     "triggered by a user gesture.";
 
+// Sumo: feature flags
+inline constexpr char kSumoAlphaFeaturesName[] =
+    "Sumo Alpha Features";
+inline constexpr char kSumoAlphaFeaturesDescription[] =
+    "Enables Sumo alpha features.";
+
+inline constexpr char kSumoKeyboardShortcutsName[] =
+    "Sumo Keyboard Shortcuts";
+inline constexpr char kSumoKeyboardShortcutsDescription[] =
+    "Enables Sumo keyboard shortcuts (Cmd+Shift+K, Cmd+Shift+L, "
+    "Option+A). Disable if these conflict with your keyboard layout.";
+
 inline constexpr char kBrowsingHistoryFilterByActorName[] =
     "Filter Browsing History By Actor";
 inline constexpr char kBrowsingHistoryFilterByActorDescription[] =
