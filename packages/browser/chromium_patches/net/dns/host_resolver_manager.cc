diff --git a/net/dns/host_resolver_manager.cc b/net/dns/host_resolver_manager.cc
index d1c6c352985fea06867afb343e567e653d26822b..e3dd42079c272bfa57eb51c480e79e7978d742a7 100644
--- a/net/dns/host_resolver_manager.cc
+++ b/net/dns/host_resolver_manager.cc
@@ -959,6 +959,18 @@ HostCache::Entry HostResolverManager::ResolveLocally(
                             HostCache::Entry::SOURCE_UNKNOWN);
   }
 
+  // Sumo: .onion names resolve only inside Tor (RFC 7686); never ask DNS, which
+  // would tell the DNS provider the onion address. Tor windows hand the name to
+  // tor over SOCKS5 and never get here.
+  {
+    const std::string hostname = job_key.host.GetHostname();
+    if (hostname == "onion" || hostname.ends_with(".onion") ||
+        hostname.ends_with(".onion.")) {
+      return HostCache::Entry(ERR_NAME_NOT_RESOLVED,
+                              HostCache::Entry::SOURCE_UNKNOWN);
+    }
+  }
+
   if (ip_address.IsValid()) {
     // Use NAT64Task for IPv4 literal when the network is IPv6 only.
     if (HostResolver::MayUseNAT64ForIPv4Literal(job_key.flags, source,
