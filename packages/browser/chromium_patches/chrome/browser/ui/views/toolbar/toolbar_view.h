diff --git a/chrome/browser/ui/views/toolbar/toolbar_view.h b/chrome/browser/ui/views/toolbar/toolbar_view.h
index 53351cbd5da88f7d188564bb9f929c36744c7658..8fcebb14d802fa5e8cc58aa4d6df55056efd4cc9 100644
--- a/chrome/browser/ui/views/toolbar/toolbar_view.h
+++ b/chrome/browser/ui/views/toolbar/toolbar_view.h
@@ -423,6 +423,8 @@ class ToolbarView : public views::AccessiblePaneView,
   raw_ptr<AvatarToolbarButton> avatar_ = nullptr;
   raw_ptr<MediaToolbarButton> media_button_ = nullptr;
   raw_ptr<BrowserAppMenuButton> app_menu_button_ = nullptr;
+  // Sumo's update notice (sumo_update_button.h); Windows only.
+  raw_ptr<ToolbarButton> sumo_update_button_ = nullptr;
 
   // The control currently holding the lock to be shown/hidden.
   std::optional<GlicNudgeTarget> locked_expansion_target_;
