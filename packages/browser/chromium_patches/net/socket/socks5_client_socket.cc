diff --git a/net/socket/socks5_client_socket.cc b/net/socket/socks5_client_socket.cc
index 3eeeb7e204c3d0040ae9277fc1eecb4fb5b684de..8c688318915e932ef85d988361aa27d86cfee850 100644
--- a/net/socket/socks5_client_socket.cc
+++ b/net/socket/socks5_client_socket.cc
@@ -224,6 +224,20 @@ int SOCKS5ClientSocket::DoLoop(int last_io_result) {
         net_log_.EndEventWithNetErrorCode(NetLogEventType::SOCKS5_GREET_READ,
                                           rv);
         break;
+      case STATE_AUTH_WRITE:
+        DCHECK_EQ(OK, rv);
+        rv = DoAuthWrite();
+        break;
+      case STATE_AUTH_WRITE_COMPLETE:
+        rv = DoAuthWriteComplete(rv);
+        break;
+      case STATE_AUTH_READ:
+        DCHECK_EQ(OK, rv);
+        rv = DoAuthRead();
+        break;
+      case STATE_AUTH_READ_COMPLETE:
+        rv = DoAuthReadComplete(rv);
+        break;
       case STATE_HANDSHAKE_WRITE:
         DCHECK_EQ(OK, rv);
         net_log_.BeginEvent(NetLogEventType::SOCKS5_HANDSHAKE_WRITE);
@@ -253,6 +267,9 @@ int SOCKS5ClientSocket::DoLoop(int last_io_result) {
 
 static constexpr std::array<uint8_t, 3> kSOCKS5GreetWriteData{
     0x05, 0x01, 0x00};  // no authentication
+// Sumo: username/password authentication only (RFC 1929).
+static constexpr std::array<uint8_t, 3> kSOCKS5GreetUserPassData{0x05, 0x01,
+                                                                 0x02};
 
 int SOCKS5ClientSocket::DoGreetWrite() {
   // Since we only have 1 byte to send the hostname length in, if the
@@ -263,8 +280,8 @@ int SOCKS5ClientSocket::DoGreetWrite() {
   }
 
   if (!write_buf_) {
-    auto greet_buffer =
-        base::MakeRefCounted<WrappedIOBuffer>(kSOCKS5GreetWriteData);
+    auto greet_buffer = base::MakeRefCounted<WrappedIOBuffer>(
+        username_.empty() ? kSOCKS5GreetWriteData : kSOCKS5GreetUserPassData);
     write_buf_ = base::MakeRefCounted<DrainableIOBuffer>(
         std::move(greet_buffer), greet_buffer->size());
   }
@@ -323,6 +340,11 @@ int SOCKS5ClientSocket::DoGreetReadComplete(int result) {
                                    "version", read_data[0]);
     return ERR_SOCKS_CONNECTION_FAILED;
   }
+  if (!username_.empty() && read_data[1] == 0x02) {
+    read_buf_.reset();
+    next_state_ = STATE_AUTH_WRITE;
+    return OK;
+  }
   if (read_data[1] != 0x00) {
     net_log_.AddEventWithIntParams(NetLogEventType::SOCKS_UNEXPECTED_AUTH,
                                    "method", read_data[1]);
@@ -334,6 +356,79 @@ int SOCKS5ClientSocket::DoGreetReadComplete(int result) {
   return OK;
 }
 
+void SOCKS5ClientSocket::SetUsernamePassword(std::string username,
+                                             std::string password) {
+  username_ = std::move(username);
+  password_ = std::move(password);
+}
+
+int SOCKS5ClientSocket::DoAuthWrite() {
+  if (!write_buf_) {
+    // RFC 1929: VER=1, ULEN, UNAME, PLEN, PASSWD (each at most 255 bytes).
+    const std::string_view user = std::string_view(username_).substr(0, 255);
+    const std::string_view pass = std::string_view(password_).substr(0, 255);
+    std::string request;
+    request.push_back(0x01);
+    request.push_back(static_cast<char>(user.size()));
+    request.append(user);
+    request.push_back(static_cast<char>(pass.size()));
+    request.append(pass);
+    const size_t size = request.size();
+    write_buf_ = base::MakeRefCounted<DrainableIOBuffer>(
+        base::MakeRefCounted<StringIOBuffer>(std::move(request)), size);
+  }
+  next_state_ = STATE_AUTH_WRITE_COMPLETE;
+  return transport_socket_->Write(write_buf_.get(),
+                                  write_buf_->BytesRemaining(), io_callback_,
+                                  traffic_annotation_);
+}
+
+int SOCKS5ClientSocket::DoAuthWriteComplete(int result) {
+  if (result < 0) {
+    return result;
+  }
+  write_buf_->DidConsume(result);
+  if (write_buf_->BytesRemaining() == 0) {
+    write_buf_.reset();
+    next_state_ = STATE_AUTH_READ;
+  } else {
+    next_state_ = STATE_AUTH_WRITE;
+  }
+  return OK;
+}
+
+int SOCKS5ClientSocket::DoAuthRead() {
+  next_state_ = STATE_AUTH_READ_COMPLETE;
+  if (!read_buf_) {
+    read_buf_ = base::MakeRefCounted<GrowableIOBuffer>();
+    read_buf_->SetCapacity(2);
+  }
+  return transport_socket_->Read(read_buf_.get(),
+                                 read_buf_->RemainingCapacity(), io_callback_);
+}
+
+int SOCKS5ClientSocket::DoAuthReadComplete(int result) {
+  if (result < 0) {
+    return result;
+  }
+  if (result == 0) {
+    return ERR_SOCKS_CONNECTION_FAILED;
+  }
+  read_buf_->set_offset(read_buf_->offset() + result);
+  if (read_buf_->RemainingCapacity() > 0) {
+    next_state_ = STATE_AUTH_READ;
+    return OK;
+  }
+  // VER=1, STATUS=0 means accepted.
+  const bool accepted = read_buf_->span_before_offset()[1] == 0x00;
+  read_buf_.reset();
+  if (!accepted) {
+    return ERR_SOCKS_CONNECTION_FAILED;
+  }
+  next_state_ = STATE_HANDSHAKE_WRITE;
+  return OK;
+}
+
 scoped_refptr<DrainableIOBuffer> SOCKS5ClientSocket::BuildHandshakeWriteBuffer()
     const {
   std::vector<uint8_t> handshake;
