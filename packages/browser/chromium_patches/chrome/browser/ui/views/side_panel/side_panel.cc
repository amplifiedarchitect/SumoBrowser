diff --git a/chrome/browser/ui/views/side_panel/side_panel.cc b/chrome/browser/ui/views/side_panel/side_panel.cc
index 47c0674daf81594aa6da41bcb10db4e2f180c562..3a1e451d0d1f09f97b6248027e448ba4a39537ba 100644
--- a/chrome/browser/ui/views/side_panel/side_panel.cc
+++ b/chrome/browser/ui/views/side_panel/side_panel.cc
@@ -128,7 +128,7 @@ class ContentParentBackground : public views::Background {
         view->GetLocalBounds(), get_rounded_corners_callback_.Run()));
     canvas->ClipPath(path, /*do_anti_alias=*/true);
 
-      ThemedBackground::PaintBackground(canvas, view, browser_view_);
+    ThemedBackground::PaintBackground(canvas, view, browser_view_);
   }
 
  private:
@@ -735,8 +735,10 @@ double SidePanel::GetAnimationValueFor(BrowserAnimationSequence which) const {
 }
 
 bool SidePanel::ShouldShowAnimation() const {
-  bool should_show_animations =
-      gfx::Animation::ShouldRenderRichAnimation() && !animations_disabled_;
+  // Sumo: animations_disabled_sumo_ used to control animation
+  bool should_show_animations = gfx::Animation::ShouldRenderRichAnimation() &&
+                                !animations_disabled_ &&
+                                animations_disabled_sumo_;
   return should_show_animations;
 }
 
