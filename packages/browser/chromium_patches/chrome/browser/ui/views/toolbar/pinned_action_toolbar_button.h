diff --git a/chrome/browser/ui/views/toolbar/pinned_action_toolbar_button.h b/chrome/browser/ui/views/toolbar/pinned_action_toolbar_button.h
index 8e58f0704c1f93401b2be2caa847f4d60910e9c7..0d94309975ba87339475d7d771d6e978432f9580 100644
--- a/chrome/browser/ui/views/toolbar/pinned_action_toolbar_button.h
+++ b/chrome/browser/ui/views/toolbar/pinned_action_toolbar_button.h
@@ -68,6 +68,7 @@ class PinnedActionToolbarButton : public ToolbarButton {
   void SetEngagedIndicatorStyle(ActionItemEngagedIndicatorStyle style);
   void SetActionEngaged(bool action_engaged);
   void UpdateIcon() override;
+  void UpdateLabelVisibility();
   bool ShouldShowEphemerallyInToolbar();
   bool IsIconVisible() { return is_icon_visible_; }
   bool IsPinned() { return pinned_; }
