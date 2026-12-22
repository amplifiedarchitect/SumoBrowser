diff --git a/chrome/browser/ui/views/extensions/extensions_toolbar_desktop.cc b/chrome/browser/ui/views/extensions/extensions_toolbar_desktop.cc
index 462ab5bd506ae64f580f56ead2cf4230f8ae5933..a6b62b0d236fc1b63e756d01e12150db8d2d38f6 100644
--- a/chrome/browser/ui/views/extensions/extensions_toolbar_desktop.cc
+++ b/chrome/browser/ui/views/extensions/extensions_toolbar_desktop.cc
@@ -116,8 +116,8 @@ constexpr base::TimeDelta kZeroStatePromoIntervalBetweenLaunchAttempt =
     base::Minutes(2);
 
 bool ArePromotionsEnabled() {
-  PrefService* local_state = g_browser_process->local_state();
-  return local_state && local_state->GetBoolean(prefs::kPromotionsEnabled);
+  // Sumo: Google's promotions are removed.
+  return false;
 }
 
 }  // namespace
