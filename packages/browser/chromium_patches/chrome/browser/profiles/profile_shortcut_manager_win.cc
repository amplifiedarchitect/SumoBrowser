diff --git a/chrome/browser/profiles/profile_shortcut_manager_win.cc b/chrome/browser/profiles/profile_shortcut_manager_win.cc
index f4b11c40c8e070846fd68cb844e5d93dd846f4cf..750a494315024c5b0f0c671291c1866ddbc16872 100644
--- a/chrome/browser/profiles/profile_shortcut_manager_win.cc
+++ b/chrome/browser/profiles/profile_shortcut_manager_win.cc
@@ -77,7 +77,11 @@ const int kMaxProfileShortcutFileNameLength = 64;
 // Incrementing this number will cause profile icons to be regenerated on
 // profile startup (it should be incremented whenever the product/avatar icons
 // change, etc).
-const int kCurrentProfileIconVersion = 11;
+// Sumo: upstream's version + Sumo's wrestler art version. Raise the second
+// number whenever the wrestler art changes, so every profile's taskbar icon
+// ("Google Profile.ico" in the profile folder) is redrawn (art A; a
+// profile made by 148 kept showing the retired art).
+const int kCurrentProfileIconVersion = 11 + 1;
 
 bool disabled_for_unit_tests = false;
 bool disable_unpinning_for_unit_tests = false;
