diff --git a/chrome/browser/signin/account_consistency_mode_manager.cc b/chrome/browser/signin/account_consistency_mode_manager.cc
index c41ff73f9e03ca5bb2d4b57c2e60fb28dc03ebad..66634ea61789282baf72356697d6b8aa9dff3495 100644
--- a/chrome/browser/signin/account_consistency_mode_manager.cc
+++ b/chrome/browser/signin/account_consistency_mode_manager.cc
@@ -61,8 +61,8 @@ bool IsBrowserSigninAllowedByCommandLine() {
         command_line->GetSwitchValueASCII(kAllowBrowserSigninArgument);
     return base::EqualsCaseInsensitiveASCII(allowBrowserSignin, "true");
   }
-  // If the commandline flag is not provided, the default is true.
-  return true;
+  // If the commandline flag is not provided, the default is false.
+  return false;
 }
 
 // Returns true if Desktop Identity Consistency can be enabled for this build
