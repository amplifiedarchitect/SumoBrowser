diff --git a/net/base/is_potentially_trustworthy.cc b/net/base/is_potentially_trustworthy.cc
index ef29c7e19bd1e815860318756abae92b19b7c984..70b570775cb3a5292c7261fb573f7b31acfc063f 100644
--- a/net/base/is_potentially_trustworthy.cc
+++ b/net/base/is_potentially_trustworthy.cc
@@ -319,6 +319,15 @@ bool IsOriginPotentiallyTrustworthy(const url::Origin& origin) {
     return true;
   }
 
+  // Sumo: an http .onion page is a secure context, as in Tor Browser and
+  // Brave: an onion service's address is its key, and Tor encrypts the way to
+  // it end to end. Only Tor windows load .onion addresses
+  // (SumoOnionNavigationThrottle cancels them in every other window).
+  if (const std::string_view host = origin.host();
+      host == "onion" || host.ends_with(".onion")) {
+    return true;
+  }
+
   // 6. If origin’s scheme component is file, return "Potentially Trustworthy".
   //
   // This is somewhat redundant with the GetLocalSchemes-based
