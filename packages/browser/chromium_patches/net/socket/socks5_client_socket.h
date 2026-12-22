diff --git a/net/socket/socks5_client_socket.h b/net/socket/socks5_client_socket.h
index fe8da4858d69292f2baea559afe1392618e8c68b..ca910e32cc7214750270d743875a5974d06ba7c6 100644
--- a/net/socket/socks5_client_socket.h
+++ b/net/socket/socks5_client_socket.h
@@ -47,6 +47,11 @@ class NET_EXPORT_PRIVATE SOCKS5ClientSocket : public StreamSocket {
   // On destruction Disconnect() is called.
   ~SOCKS5ClientSocket() override;
 
+  // Sumo: authenticate with this username and password (RFC 1929) instead of
+  // offering no authentication. Tor isolates circuits by SOCKS credentials;
+  // Sumo's Tor windows pass the page's site (socks_connect_job.cc).
+  void SetUsernamePassword(std::string username, std::string password);
+
   // StreamSocket implementation.
 
   // Does the SOCKS handshake and completes the protocol.
@@ -82,6 +87,10 @@ class NET_EXPORT_PRIVATE SOCKS5ClientSocket : public StreamSocket {
     STATE_GREET_WRITE_COMPLETE,
     STATE_GREET_READ,
     STATE_GREET_READ_COMPLETE,
+    STATE_AUTH_WRITE,
+    STATE_AUTH_WRITE_COMPLETE,
+    STATE_AUTH_READ,
+    STATE_AUTH_READ_COMPLETE,
     STATE_HANDSHAKE_WRITE,
     STATE_HANDSHAKE_WRITE_COMPLETE,
     STATE_HANDSHAKE_READ,
@@ -116,6 +125,10 @@ class NET_EXPORT_PRIVATE SOCKS5ClientSocket : public StreamSocket {
   int DoGreetReadComplete(int result);
   int DoGreetWrite();
   int DoGreetWriteComplete(int result);
+  int DoAuthWrite();
+  int DoAuthWriteComplete(int result);
+  int DoAuthRead();
+  int DoAuthReadComplete(int result);
 
   // Creates a DrainableIOBuffer containing the SOCKS handshake.
   scoped_refptr<DrainableIOBuffer> BuildHandshakeWriteBuffer() const;
@@ -145,6 +158,10 @@ class NET_EXPORT_PRIVATE SOCKS5ClientSocket : public StreamSocket {
 
   const HostPortPair destination_;
 
+  // Sumo: RFC 1929 credentials; empty username = no authentication.
+  std::string username_;
+  std::string password_;
+
   NetLogWithSource net_log_;
 
   // Traffic annotation for socket control.
