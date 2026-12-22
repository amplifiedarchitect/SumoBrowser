diff --git a/chrome/browser/ui/views/toolbar/pinned_toolbar_actions_container.h b/chrome/browser/ui/views/toolbar/pinned_toolbar_actions_container.h
index 3646599078ae7075acffda0821a22d6c840d930a..d899724a1a19d785bfe8736756d064a75ac7b8e7 100644
--- a/chrome/browser/ui/views/toolbar/pinned_toolbar_actions_container.h
+++ b/chrome/browser/ui/views/toolbar/pinned_toolbar_actions_container.h
@@ -57,6 +57,9 @@ class PinnedToolbarActionsContainer
   // ToolbarIconContainerView:
   void UpdateAllIcons() override;
 
+  // Updates label visibility on all buttons based on pref.
+  void UpdateAllLabels();
+
   // views::View:
   void AddedToWidget() override;
   bool GetDropFormats(int* formats,
@@ -73,6 +76,7 @@ class PinnedToolbarActionsContainer
   void OnActionAddedLocally(actions::ActionId id) override;
   void OnActionRemovedLocally(actions::ActionId id) override;
   void OnActionsChanged() override;
+  void OnLabelsVisibilityChanged() override;
 
   // views::DragController:
   void WriteDragDataForView(View* sender,
