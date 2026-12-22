diff --git a/chrome/browser/ui/views/location_bar/location_bar_view.cc b/chrome/browser/ui/views/location_bar/location_bar_view.cc
index 0bf5b0e521edb4bf56e6eacac405eca784589206..43cdf5f877b5a982fec27e63d0d87baed01346b2 100644
--- a/chrome/browser/ui/views/location_bar/location_bar_view.cc
+++ b/chrome/browser/ui/views/location_bar/location_bar_view.cc
@@ -67,6 +67,8 @@
 #include "chrome/browser/ui/views/location_bar/location_icon_view.h"
 #include "chrome/browser/ui/views/location_bar/omnibox_popup_file_selector.h"
 #include "chrome/browser/ui/views/location_bar/selected_keyword_view.h"
+#include "chrome/browser/ui/views/location_bar/sumo_onion_location_button.h"
+#include "chrome/browser/ui/views/location_bar/sumo_shields_button.h"
 #include "chrome/browser/ui/views/omnibox/omnibox_context_menu.h"
 #include "chrome/browser/ui/views/omnibox/omnibox_popup_aim_presenter.h"
 #include "chrome/browser/ui/views/omnibox/omnibox_popup_closer.h"
@@ -536,6 +538,15 @@ void LocationBarView::Init() {
     }
   }
 
+  // Sumo: the Shields button (browser windows; not popups or dialogs).
+  if (browser_ && !is_popup_mode_) {
+    sumo_shields_button_ =
+        AddChildView(std::make_unique<SumoShieldsButton>(browser_));
+    // "Open in Tor": while the page names its .onion address.
+    sumo_onion_location_button_ =
+        AddChildView(std::make_unique<SumoOnionLocationButton>());
+  }
+
   auto clear_all_button = views::CreateVectorImageButton(base::BindRepeating(
       static_cast<void (OmniboxView::*)(const std::u16string&)>(
           &OmniboxView::SetUserText),
@@ -922,6 +933,18 @@ void LocationBarView::Layout(PassKey) {
     }
   };
 
+  // Sumo: the Shields button is the rightmost trailing decoration.
+  if (sumo_shields_button_) {
+    add_trailing_decoration(sumo_shields_button_, /*intra_item_padding=*/0,
+                            /*edge_padding=*/trailing_decorations_edge_padding);
+  }
+  // Sumo: "Open in Tor" sits left of the Shields button.
+  if (sumo_onion_location_button_) {
+    add_trailing_decoration(sumo_onion_location_button_,
+                            /*intra_item_padding=*/4,
+                            /*edge_padding=*/trailing_decorations_edge_padding);
+  }
+
   if (features::IsPageActionsElevatedToolbarEnabled()) {
     if (page_action_container_ && page_action_container_->GetVisible()) {
       const bool is_capsule_active = page_action_container_->IsCapsuleActive();
@@ -1117,6 +1140,13 @@ void LocationBarView::Update(WebContents* contents) {
   // So we can determine whether page actions should be hidden or not.
   RefreshPageActionContainerViewAndIconsVisibility(
       /*should_hide_page_actions=*/ShouldHidePageActionIcons());
+  if (sumo_shields_button_) {
+    sumo_shields_button_->Update(GetWebContents(), ShouldHidePageActionIcons());
+  }
+  if (sumo_onion_location_button_) {
+    sumo_onion_location_button_->Update(GetWebContents(),
+                                        ShouldHidePageActionIcons());
+  }
 
   OnChangedImpl(/*suppress_animations=*/skip_redundant_updates &&
                 contents != nullptr);  // NOTE: Triggers layout.
@@ -1489,6 +1519,8 @@ int LocationBarView::GetMinimumLeadingWidth() const {
 
 int LocationBarView::GetMinimumTrailingWidth() const {
   int trailing_width = IncrementalMinimumWidth(page_action_container_);
+  trailing_width += IncrementalMinimumWidth(sumo_shields_button_);
+  trailing_width += IncrementalMinimumWidth(sumo_onion_location_button_);
 
   for (ContentSettingImageView* content_setting_view : content_setting_views_) {
     trailing_width += IncrementalMinimumWidth(content_setting_view);
