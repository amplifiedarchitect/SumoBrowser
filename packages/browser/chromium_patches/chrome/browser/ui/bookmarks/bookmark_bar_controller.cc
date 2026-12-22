diff --git a/chrome/browser/ui/bookmarks/bookmark_bar_controller.cc b/chrome/browser/ui/bookmarks/bookmark_bar_controller.cc
index 8ac4f45ab906336aa4605e99be93b0c080a8fa0e..224e9c4343149ed6c652dfb16b57ee5080c4fd1f 100644
--- a/chrome/browser/ui/bookmarks/bookmark_bar_controller.cc
+++ b/chrome/browser/ui/bookmarks/bookmark_bar_controller.cc
@@ -9,6 +9,7 @@
 #include "build/build_config.h"
 #include "chrome/browser/bookmarks/bookmark_bar_utils.h"
 #include "chrome/browser/bookmarks/bookmark_model_factory.h"
+#include "chrome/browser/sumo/core/sumo_prefs.h"
 #include "chrome/browser/defaults.h"
 #include "chrome/browser/profiles/profile.h"
 #include "chrome/browser/search/search.h"
@@ -94,7 +95,16 @@ BookmarkBarController::BookmarkBarController(BrowserWindowInterface& browser,
   // Set up preference observer for bookmark bar visibility.
   Profile* profile = browser_->GetProfile();
   PrefService* prefs = profile->GetPrefs();
+  // Seed Chromium's pref before this controller computes its initial state.
+  // Existing upstream user choices win; later Sumo setting changes
+  // explicitly update the upstream pref observed below. The window-scoped
+  // registrar removes this callback before the profile's prefs are destroyed.
+  sumo::SyncShowTabGroupsInBookmarkBarPref(prefs);
   pref_change_registrar_.Init(prefs);
+  pref_change_registrar_.Add(
+      sumo::prefs::kShowTabGroupsInBookmarkBar,
+      base::BindRepeating(&sumo::ApplyShowTabGroupsInBookmarkBarPref,
+                          base::Unretained(prefs)));
   pref_change_registrar_.Add(
       bookmarks::prefs::kShowBookmarkBar,
       base::BindRepeating(&BookmarkBarController::UpdateBookmarkBarState,
