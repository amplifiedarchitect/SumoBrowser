diff --git a/chrome/browser/ui/ui_features.h b/chrome/browser/ui/ui_features.h
index b90b7c948ff96811abb262dae17d12282af2d50c..1f162cfb40c07a8393b0a6ec8395d9c5ad9e1642 100644
--- a/chrome/browser/ui/ui_features.h
+++ b/chrome/browser/ui/ui_features.h
@@ -239,6 +239,9 @@ BASE_DECLARE_FEATURE_PARAM(base::TimeDelta, kSplitViewDragAndDropMaxDelay);
 BASE_DECLARE_FEATURE_PARAM(int, kSplitViewDragAndDropMinDistanceThreshold);
 BASE_DECLARE_FEATURE_PARAM(int, kSplitViewDragAndDropMaxDistanceThreshold);
 
+// Sumo: feature declarations
+BASE_DECLARE_FEATURE(kThirdPartyLlmPanel);
+
 BASE_DECLARE_FEATURE(kTabCopyLinks);
 
 BASE_DECLARE_FEATURE(kCollapseTabGroupDuringDrag);
