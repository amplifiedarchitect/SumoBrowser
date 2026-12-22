diff --git a/chrome/browser/ui/toasts/api/toast_id.cc b/chrome/browser/ui/toasts/api/toast_id.cc
index 6e327359e3fb7d51080a4c383277c9c298fde3ea..478758121229787cd98750ceaac08e54d54827cc 100644
--- a/chrome/browser/ui/toasts/api/toast_id.cc
+++ b/chrome/browser/ui/toasts/api/toast_id.cc
@@ -152,6 +152,8 @@ std::string_view GetToastName(ToastId toast_id) {
       return "TtcSafetyBlockedError";
     case ToastId::kIndigoWebAndAppActivityOff:
       return "IndigoWebAndAppActivityOff";
+    case ToastId::kSumoToast:
+      return "BrowserOSToast";
   }
 
   NOTREACHED();
