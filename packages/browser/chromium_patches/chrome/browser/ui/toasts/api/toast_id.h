diff --git a/chrome/browser/ui/toasts/api/toast_id.h b/chrome/browser/ui/toasts/api/toast_id.h
index 8711b2eb8602a36bc555d3dc5be0a2f83b1fd065..1d50e4ec3cfb1ca989899cef4e355618b787eb55 100644
--- a/chrome/browser/ui/toasts/api/toast_id.h
+++ b/chrome/browser/ui/toasts/api/toast_id.h
@@ -94,7 +94,8 @@ enum class ToastId {
   kContextualTasksCitationNotFound = 71,
   kTtcSafetyBlockedError = 72,
   kIndigoWebAndAppActivityOff = 73,
-  kMaxValue = kIndigoWebAndAppActivityOff,
+  kSumoToast = 74,
+  kMaxValue = kSumoToast,
 };
 // LINT.ThenChange(/tools/metrics/histograms/metadata/toasts/enums.xml:ToastId)
 
