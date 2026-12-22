diff --git a/chrome/browser/ui/views/location_bar/location_bar_view.h b/chrome/browser/ui/views/location_bar/location_bar_view.h
index ed670840a80e133a218ed12f8172de093c38891b..289fb97e60a80393f8fb966fa430d7b5968722a2 100644
--- a/chrome/browser/ui/views/location_bar/location_bar_view.h
+++ b/chrome/browser/ui/views/location_bar/location_bar_view.h
@@ -67,6 +67,8 @@ class OmniboxViewViews;
 class PermissionDashboardView;
 class Profile;
 class SelectedKeywordView;
+class SumoOnionLocationButton;
+class SumoShieldsButton;
 class PrefChangeRegistrar;
 
 namespace page_actions {
@@ -631,6 +633,10 @@ class LocationBarView
   raw_ptr<page_actions::PageActionContainerView> page_action_container_ =
       nullptr;
 
+  // Sumo: the Shields button, rightmost (blocked count, per-site switch).
+  raw_ptr<SumoShieldsButton> sumo_shields_button_ = nullptr;
+  raw_ptr<SumoOnionLocationButton> sumo_onion_location_button_ = nullptr;
+
   // An [x] that appears in touch mode (when the OSK is visible) and allows the
   // user to clear all text.
   raw_ptr<views::ImageButton> clear_all_button_ = nullptr;
