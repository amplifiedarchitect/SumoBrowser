diff --git a/chrome/browser/sumo/server/sumo_server_proxy.cc b/chrome/browser/sumo/server/sumo_server_proxy.cc
new file mode 100644
index 0000000000000000000000000000000000000000..808a2794eaf7bf34fb499528859c9c51fd984a97
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_proxy.cc
@@ -0,0 +1,911 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_proxy.h"
+
+#include <algorithm>
+#include <memory>
+#include <string>
+#include <string_view>
+#include <utility>
+#include <vector>
+
+#include "base/auto_reset.h"
+#include "base/check.h"
+#include "base/containers/span.h"
+#include "base/functional/bind.h"
+#include "base/functional/callback.h"
+#include "base/logging.h"
+#include "base/memory/ref_counted.h"
+#include "base/strings/strcat.h"
+#include "base/strings/string_number_conversions.h"
+#include "base/strings/string_split.h"
+#include "base/strings/string_util.h"
+#include "base/task/single_thread_task_runner.h"
+#include "base/time/time.h"
+#include "base/timer/timer.h"
+#include "crypto/secure_util.h"
+#include "net/base/address_list.h"
+#include "net/base/io_buffer.h"
+#include "net/base/ip_address.h"
+#include "net/base/net_errors.h"
+#include "net/http/http_util.h"
+#include "net/log/net_log_source.h"
+#include "net/socket/stream_socket.h"
+#include "net/socket/tcp_client_socket.h"
+#include "net/socket/tcp_server_socket.h"
+#include "net/traffic_annotation/network_traffic_annotation.h"
+
+namespace sumo {
+
+namespace {
+
+constexpr int kBackLog = 10;
+constexpr int kBufferSize = 16 * 1024;
+// How long a refused client may keep sending before the port hangs up.
+constexpr base::TimeDelta kLingerAfterReply = base::Seconds(1);
+// Content-Length values longer than this are refused (about 1 EB).
+constexpr size_t kMaxContentLengthDigits = 18;
+
+constexpr char kServiceUnavailableResponse[] =
+    "HTTP/1.1 503 Service Unavailable\r\n"
+    "Content-Type: text/plain\r\n"
+    "Content-Length: 19\r\n"
+    "Connection: close\r\n"
+    "\r\n"
+    "Service Unavailable";
+
+net::NetworkTrafficAnnotationTag kSumoProxyPumpTrafficAnnotation =
+    net::DefineNetworkTrafficAnnotation("sumo_proxy_pump", R"(
+      semantics {
+        sender: "Sumo Server Proxy"
+        description:
+          "Passes MCP requests that carry the MCP key from clients on this "
+          "computer to the Sumo sidecar server on loopback, and copies its "
+          "responses back."
+        trigger: "A client on this computer connects to the Sumo MCP port."
+        data: "MCP requests and responses."
+        destination: LOCAL
+      }
+      policy {
+        cookies_allowed: NO
+        setting: "This feature cannot be disabled by settings."
+        policy_exception_justification:
+          "Local proxy for Sumo server functionality."
+      })");
+
+std::string Reply(int status) {
+  std::string_view reason;
+  std::string_view extra;
+  std::string_view body;
+  switch (status) {
+    case 401:
+      reason = "Unauthorized";
+      extra = "WWW-Authenticate: Bearer realm=\"Sumo\"\r\n";
+      body =
+          "This port answers only Sumo's MCP, with its key "
+          "(Sumo Settings > MCP).\n";
+      break;
+    case 404:
+      reason = "Not Found";
+      body = "Sumo's MCP is at /mcp.\n";
+      break;
+    case 503:
+      return kServiceUnavailableResponse;
+    default:
+      reason = "Bad Request";
+      body = "Bad request.\n";
+      break;
+  }
+  return base::StrCat({"HTTP/1.1 ", base::NumberToString(status), " ", reason,
+                       "\r\n", extra,
+                       "Content-Type: text/plain; charset=utf-8\r\n"
+                       "Content-Length: ",
+                       base::NumberToString(body.size()),
+                       "\r\n"
+                       "Connection: close\r\n"
+                       "\r\n",
+                       body});
+}
+
+int StatusFor(mcp_port::Verdict verdict) {
+  switch (verdict) {
+    case mcp_port::Verdict::kUnauthorized:
+      return 401;
+    case mcp_port::Verdict::kNotFound:
+      return 404;
+    case mcp_port::Verdict::kBadRequest:
+    case mcp_port::Verdict::kPass:
+      return 400;
+  }
+  return 400;
+}
+
+bool IsHeaderValueChar(char c) {
+  const unsigned char u = static_cast<unsigned char>(c);
+  return c == '\t' || (u >= 0x20 && u != 0x7f);
+}
+
+// Headers a client may not hand to the agent server: the MCP key, and every
+// X-Sumo-* header (Sumo's own) but a browser-tool lease.
+bool IsStrippedHeader(std::string_view lower_name) {
+  return lower_name == "authorization" ||
+         (lower_name.starts_with("x-sumo-") &&
+          lower_name != "x-sumo-internal-lease");
+}
+
+// A LF without its CR, or a CR followed by anything but LF (a CR at the very
+// end may still get its LF).
+bool HasBareLineEnd(std::string_view bytes) {
+  for (size_t i = 0; i < bytes.size(); ++i) {
+    if (bytes[i] == '\n' && (i == 0 || bytes[i - 1] != '\r')) {
+      return true;
+    }
+    if (bytes[i] == '\r' && i + 1 < bytes.size() && bytes[i + 1] != '\n') {
+      return true;
+    }
+  }
+  return false;
+}
+
+bool KeyMatches(std::string_view given, std::string_view expected) {
+  if (expected.empty() || given.size() != expected.size()) {
+    return false;
+  }
+  return crypto::SecureMemEqual(base::as_byte_span(given),
+                                base::as_byte_span(expected));
+}
+
+}  // namespace
+
+namespace mcp_port {
+
+CheckedHead CheckRequestHead(std::string_view head,
+                             std::string_view mcp_key,
+                             std::string_view launch_key,
+                             std::string_view mcp_port_key) {
+  CheckedHead out;
+  out.verdict = Verdict::kBadRequest;
+
+  if (head.size() > kMaxHeadBytes || !head.ends_with("\r\n\r\n")) {
+    return out;
+  }
+  // CR only before LF, LF only after CR, no NUL.
+  for (size_t i = 0; i < head.size(); ++i) {
+    const char c = head[i];
+    if (c == '\0') {
+      return out;
+    }
+    if (c == '\r' && (i + 1 >= head.size() || head[i + 1] != '\n')) {
+      return out;
+    }
+    if (c == '\n' && (i == 0 || head[i - 1] != '\r')) {
+      return out;
+    }
+  }
+
+  const std::vector<std::string_view> lines = base::SplitStringPieceUsingSubstr(
+      head.substr(0, head.size() - 4), "\r\n", base::KEEP_WHITESPACE,
+      base::SPLIT_WANT_ALL);
+  if (lines.empty()) {
+    return out;
+  }
+
+  // Request line: METHOD SP target SP HTTP/1.x
+  const std::vector<std::string_view> request_line = base::SplitStringPiece(
+      lines[0], " ", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL);
+  if (request_line.size() != 3) {
+    return out;
+  }
+  const std::string_view method = request_line[0];
+  const std::string_view target = request_line[1];
+  const std::string_view version = request_line[2];
+  if (method.empty() || method.size() > 16) {
+    return out;
+  }
+  for (char c : method) {
+    if (!base::IsAsciiUpper(c)) {
+      return out;
+    }
+  }
+  if (target.empty()) {
+    return out;
+  }
+  for (char c : target) {
+    const unsigned char u = static_cast<unsigned char>(c);
+    if (u <= 0x20 || u >= 0x7f) {
+      return out;
+    }
+  }
+  if (version != "HTTP/1.1" && version != "HTTP/1.0") {
+    return out;
+  }
+
+  std::string kept;
+  bool has_content_length = false;
+  uint64_t content_length = 0;
+  bool has_authorization = false;
+  std::string_view authorization;
+  for (size_t i = 1; i < lines.size(); ++i) {
+    const std::string_view line = lines[i];
+    if (line.empty() || line[0] == ' ' || line[0] == '\t') {
+      return out;  // a folded line, or a blank line inside the head
+    }
+    const size_t colon = line.find(':');
+    if (colon == std::string_view::npos || colon == 0) {
+      return out;
+    }
+    const std::string_view name = line.substr(0, colon);
+    if (!net::HttpUtil::IsToken(name)) {
+      return out;
+    }
+    const std::string_view value =
+        base::TrimString(line.substr(colon + 1), " \t", base::TRIM_ALL);
+    for (char c : value) {
+      if (!IsHeaderValueChar(c)) {
+        return out;
+      }
+    }
+    const std::string lower_name = base::ToLowerASCII(name);
+    if (lower_name == "transfer-encoding" || lower_name == "upgrade") {
+      return out;
+    }
+    if (lower_name == "content-length") {
+      if (has_content_length || value.empty() ||
+          value.size() > kMaxContentLengthDigits) {
+        return out;
+      }
+      for (char c : value) {
+        if (!base::IsAsciiDigit(c)) {
+          return out;
+        }
+      }
+      if (!base::StringToUint64(value, &content_length)) {
+        return out;
+      }
+      has_content_length = true;
+    }
+    if (lower_name == "authorization") {
+      if (has_authorization) {
+        return out;
+      }
+      has_authorization = true;
+      authorization = value;
+    }
+    if (IsStrippedHeader(lower_name)) {
+      continue;
+    }
+    kept.append(line);
+    kept.append("\r\n");
+  }
+
+  constexpr std::string_view kBearer = "bearer ";
+  if (!has_authorization || authorization.size() <= kBearer.size() ||
+      !base::EqualsCaseInsensitiveASCII(authorization.substr(0, kBearer.size()),
+                                        kBearer) ||
+      !KeyMatches(authorization.substr(kBearer.size()), mcp_key)) {
+    out.verdict = Verdict::kUnauthorized;
+    return out;
+  }
+
+  if (target != "/mcp" && !target.starts_with("/mcp?")) {
+    out.verdict = Verdict::kNotFound;
+    return out;
+  }
+
+  out.verdict = Verdict::kPass;
+  out.body_length = content_length;
+  out.forwarded_head = base::StrCat({lines[0], "\r\n", kept});
+  if (!launch_key.empty()) {
+    out.forwarded_head.append(
+        base::StrCat({"X-Sumo-Key: ", launch_key, "\r\n"}));
+  }
+  if (!mcp_port_key.empty()) {
+    out.forwarded_head.append(
+        base::StrCat({"X-Sumo-Mcp-Port: ", mcp_port_key, "\r\n"}));
+  }
+  out.forwarded_head.append("\r\n");
+  return out;
+}
+
+}  // namespace mcp_port
+
+// One client connection. Client to agent server: each request's head is read
+// whole and checked before any of it is passed on, then exactly its body is
+// passed on, then the next head is read. Agent server to client: bytes are
+// copied unchanged. A refused request gets its status, then the connection
+// ends.
+class SumoServerProxy::Connection {
+ public:
+  Connection(std::unique_ptr<net::StreamSocket> client_socket,
+             int backend_port,
+             std::string mcp_key,
+             std::string launch_key,
+             std::string mcp_port_key,
+             base::OnceClosure on_finished)
+      : client_(std::move(client_socket)),
+        backend_port_(backend_port),
+        mcp_key_(std::move(mcp_key)),
+        launch_key_(std::move(launch_key)),
+        mcp_port_key_(std::move(mcp_port_key)),
+        on_finished_(std::move(on_finished)),
+        client_read_buffer_(
+            base::MakeRefCounted<net::IOBufferWithSize>(kBufferSize)),
+        backend_read_buffer_(
+            base::MakeRefCounted<net::IOBufferWithSize>(kBufferSize)) {}
+
+  Connection(const Connection&) = delete;
+  Connection& operator=(const Connection&) = delete;
+
+  ~Connection() { DCHECK_CALLED_ON_VALID_THREAD(thread_checker_); }
+
+  void Start() { PumpClientToBackend(); }
+
+ private:
+  enum class State { kHead, kBody };
+
+  // ── client → agent server ───────────────────────────────────────────
+
+  void PumpClientToBackend() {
+    DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+    if (in_client_pump_) {
+      return;
+    }
+    base::AutoReset<bool> guard(&in_client_pump_, true);
+
+    while (!finished_ && !refusing_) {
+      if (backend_write_ || !to_backend_.empty()) {
+        if (!backend_connected_) {
+          ConnectBackend();
+          return;
+        }
+        if (backend_write_in_flight_) {
+          return;
+        }
+        if (!backend_write_) {
+          const size_t size = to_backend_.size();
+          backend_write_ = base::MakeRefCounted<net::DrainableIOBuffer>(
+              base::MakeRefCounted<net::StringIOBuffer>(std::move(to_backend_)),
+              size);
+          to_backend_.clear();
+        }
+        const int result = backend_->Write(
+            backend_write_.get(), backend_write_->BytesRemaining(),
+            base::BindOnce(&Connection::OnBackendWritten,
+                           weak_factory_.GetWeakPtr()),
+            kSumoProxyPumpTrafficAnnotation);
+        if (result == net::ERR_IO_PENDING) {
+          backend_write_in_flight_ = true;
+          return;
+        }
+        if (!ConsumeBackendWrite(result)) {
+          return;
+        }
+        continue;
+      }
+
+      if (!TakeCheckedBytes()) {
+        return;  // refused
+      }
+      if (!to_backend_.empty()) {
+        continue;
+      }
+
+      if (client_read_in_flight_) {
+        return;
+      }
+      const int result = client_->Read(
+          client_read_buffer_.get(), kBufferSize,
+          base::BindOnce(&Connection::OnClientRead,
+                         weak_factory_.GetWeakPtr()));
+      if (result == net::ERR_IO_PENDING) {
+        client_read_in_flight_ = true;
+        return;
+      }
+      if (result <= 0) {
+        Finish();
+        return;
+      }
+      from_client_.append(client_read_buffer_->data(), result);
+    }
+  }
+
+  void OnClientRead(int result) {
+    DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+    client_read_in_flight_ = false;
+    if (lingering_) {
+      OnLingerRead(result);
+      return;
+    }
+    if (refusing_) {
+      return;  // the reply is on its way; StartLinger reads from here on
+    }
+    if (result <= 0) {
+      Finish();
+      return;
+    }
+    from_client_.append(client_read_buffer_->data(), result);
+    PumpClientToBackend();
+  }
+
+  // Moves checked bytes from `from_client_` to `to_backend_`: whole heads that
+  // pass, and body bytes. Returns false when a request was refused.
+  bool TakeCheckedBytes() {
+    while (!from_client_.empty()) {
+      if (state_ == State::kBody) {
+        const size_t take = static_cast<size_t>(
+            std::min<uint64_t>(body_left_, from_client_.size()));
+        to_backend_.append(from_client_, 0, take);
+        from_client_.erase(0, take);
+        body_left_ -= take;
+        if (body_left_ == 0) {
+          state_ = State::kHead;
+        }
+        continue;
+      }
+
+      const size_t end = from_client_.find("\r\n\r\n");
+      if (end == std::string::npos) {
+        if (from_client_.size() > mcp_port::kMaxHeadBytes ||
+            HasBareLineEnd(from_client_)) {
+          Refuse(400);
+          return false;
+        }
+        return true;  // the head is not all here yet
+      }
+      const size_t head_size = end + 4;
+      mcp_port::CheckedHead checked = mcp_port::CheckRequestHead(
+          std::string_view(from_client_).substr(0, head_size), mcp_key_,
+          launch_key_, mcp_port_key_);
+      if (checked.verdict != mcp_port::Verdict::kPass) {
+        Refuse(StatusFor(checked.verdict));
+        return false;
+      }
+      from_client_.erase(0, head_size);
+      to_backend_.append(checked.forwarded_head);
+      body_left_ = checked.body_length;
+      if (body_left_ > 0) {
+        state_ = State::kBody;
+      }
+    }
+    return true;
+  }
+
+  void ConnectBackend() {
+    if (backend_connecting_) {
+      return;
+    }
+    if (backend_port_ <= 0) {
+      Refuse(503);
+      return;
+    }
+    backend_connecting_ = true;
+    backend_ = std::make_unique<net::TCPClientSocket>(
+        net::AddressList::CreateFromIPAddress(net::IPAddress::IPv4Localhost(),
+                                              backend_port_),
+        nullptr, nullptr, nullptr, net::NetLogSource(),
+        net::handles::kInvalidNetworkHandle);
+    const int result = backend_->Connect(base::BindOnce(
+        &Connection::OnBackendConnected, weak_factory_.GetWeakPtr()));
+    if (result != net::ERR_IO_PENDING) {
+      // Never re-enter the pump that called us.
+      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
+          FROM_HERE, base::BindOnce(&Connection::OnBackendConnected,
+                                    weak_factory_.GetWeakPtr(), result));
+    }
+  }
+
+  void OnBackendConnected(int result) {
+    DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+    backend_connecting_ = false;
+    if (finished_ || refusing_) {
+      return;
+    }
+    if (result != net::OK) {
+      Refuse(503);
+      return;
+    }
+    backend_connected_ = true;
+    PumpClientToBackend();
+    PumpBackendToClient();
+  }
+
+  void OnBackendWritten(int result) {
+    DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+    backend_write_in_flight_ = false;
+    if (!ConsumeBackendWrite(result)) {
+      return;
+    }
+    PumpClientToBackend();
+  }
+
+  bool ConsumeBackendWrite(int result) {
+    if (result <= 0) {
+      Finish();
+      return false;
+    }
+    backend_write_->DidConsume(result);
+    if (backend_write_->BytesRemaining() == 0) {
+      backend_write_.reset();
+    }
+    return true;
+  }
+
+  // ── agent server → client ───────────────────────────────────────────
+
+  void PumpBackendToClient() {
+    DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+    if (in_backend_pump_) {
+      return;
+    }
+    base::AutoReset<bool> guard(&in_backend_pump_, true);
+
+    while (!finished_) {
+      if (client_write_ || !to_client_.empty()) {
+        if (client_write_in_flight_) {
+          return;
+        }
+        if (!client_write_) {
+          const size_t size = to_client_.size();
+          client_write_ = base::MakeRefCounted<net::DrainableIOBuffer>(
+              base::MakeRefCounted<net::StringIOBuffer>(std::move(to_client_)),
+              size);
+          to_client_.clear();
+        }
+        const int result = client_->Write(
+            client_write_.get(), client_write_->BytesRemaining(),
+            base::BindOnce(&Connection::OnClientWritten,
+                           weak_factory_.GetWeakPtr()),
+            kSumoProxyPumpTrafficAnnotation);
+        if (result == net::ERR_IO_PENDING) {
+          client_write_in_flight_ = true;
+          return;
+        }
+        if (!ConsumeClientWrite(result)) {
+          return;
+        }
+        continue;
+      }
+
+      if (refusing_) {
+        if (reply_queued_) {
+          StartLinger();
+          return;
+        }
+        reply_queued_ = true;
+        to_client_ = Reply(refusal_status_);
+        continue;
+      }
+
+      if (!backend_connected_ || backend_read_in_flight_) {
+        return;
+      }
+      const int result = backend_->Read(
+          backend_read_buffer_.get(), kBufferSize,
+          base::BindOnce(&Connection::OnBackendRead,
+                         weak_factory_.GetWeakPtr()));
+      if (result == net::ERR_IO_PENDING) {
+        backend_read_in_flight_ = true;
+        return;
+      }
+      if (result <= 0) {
+        Finish();
+        return;
+      }
+      to_client_.assign(backend_read_buffer_->data(), result);
+    }
+  }
+
+  void OnBackendRead(int result) {
+    DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+    backend_read_in_flight_ = false;
+    if (refusing_) {
+      return;
+    }
+    if (result <= 0) {
+      Finish();
+      return;
+    }
+    to_client_.assign(backend_read_buffer_->data(), result);
+    PumpBackendToClient();
+  }
+
+  void OnClientWritten(int result) {
+    DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+    client_write_in_flight_ = false;
+    if (!ConsumeClientWrite(result)) {
+      return;
+    }
+    PumpBackendToClient();
+  }
+
+  bool ConsumeClientWrite(int result) {
+    if (result <= 0) {
+      Finish();
+      return false;
+    }
+    client_write_->DidConsume(result);
+    if (client_write_->BytesRemaining() == 0) {
+      client_write_.reset();
+    }
+    return true;
+  }
+
+  // ── refusing ────────────────────────────────────────────────────────
+
+  // Stops passing anything on, sends `status` once whatever is already on its
+  // way to the client is sent, then ends the connection.
+  void Refuse(int status) {
+    if (refusing_ || finished_) {
+      return;
+    }
+    refusing_ = true;
+    refusal_status_ = status;
+    from_client_.clear();
+    to_backend_.clear();
+    backend_write_.reset();
+    backend_write_in_flight_ = false;
+    backend_read_in_flight_ = false;
+    backend_connected_ = false;
+    backend_.reset();
+    to_client_.clear();
+    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
+        FROM_HERE, base::BindOnce(&Connection::PumpBackendToClient,
+                                  weak_factory_.GetWeakPtr()));
+  }
+
+  // The reply is sent. Reads what the client still sends, so closing does
+  // not reset the connection before the client has read the reply.
+  void StartLinger() {
+    if (lingering_) {
+      return;
+    }
+    lingering_ = true;
+    linger_timer_.Start(
+        FROM_HERE, kLingerAfterReply,
+        base::BindOnce(&Connection::Finish, weak_factory_.GetWeakPtr()));
+    LingerRead();
+  }
+
+  void LingerRead() {
+    while (!finished_ && !client_read_in_flight_) {
+      const int result = client_->Read(
+          client_read_buffer_.get(), kBufferSize,
+          base::BindOnce(&Connection::OnClientRead,
+                         weak_factory_.GetWeakPtr()));
+      if (result == net::ERR_IO_PENDING) {
+        client_read_in_flight_ = true;
+        return;
+      }
+      if (result <= 0) {
+        Finish();
+        return;
+      }
+    }
+  }
+
+  void OnLingerRead(int result) {
+    if (result <= 0) {
+      Finish();
+      return;
+    }
+    LingerRead();
+  }
+
+  // Ends the connection. The proxy deletes it in a later task, never inside
+  // one of its own callbacks.
+  void Finish() {
+    if (finished_) {
+      return;
+    }
+    finished_ = true;
+    linger_timer_.Stop();
+    if (on_finished_) {
+      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
+          FROM_HERE, std::move(on_finished_));
+    }
+  }
+
+  std::unique_ptr<net::StreamSocket> client_;
+  std::unique_ptr<net::TCPClientSocket> backend_;
+  const int backend_port_;
+  const std::string mcp_key_;
+  const std::string launch_key_;
+  const std::string mcp_port_key_;
+  base::OnceClosure on_finished_;
+
+  scoped_refptr<net::IOBufferWithSize> client_read_buffer_;
+  scoped_refptr<net::IOBufferWithSize> backend_read_buffer_;
+  std::string from_client_;
+  std::string to_backend_;
+  scoped_refptr<net::DrainableIOBuffer> backend_write_;
+  std::string to_client_;
+  scoped_refptr<net::DrainableIOBuffer> client_write_;
+
+  State state_ = State::kHead;
+  uint64_t body_left_ = 0;
+  bool in_client_pump_ = false;
+  bool in_backend_pump_ = false;
+  bool client_read_in_flight_ = false;
+  bool client_write_in_flight_ = false;
+  bool backend_connecting_ = false;
+  bool backend_connected_ = false;
+  bool backend_read_in_flight_ = false;
+  bool backend_write_in_flight_ = false;
+  bool refusing_ = false;
+  int refusal_status_ = 400;
+  bool reply_queued_ = false;
+  bool lingering_ = false;
+  bool finished_ = false;
+  base::OneShotTimer linger_timer_;
+
+  THREAD_CHECKER(thread_checker_);
+
+  base::WeakPtrFactory<Connection> weak_factory_{this};
+};
+
+SumoServerProxy::SumoServerProxy() {
+  DETACH_FROM_THREAD(thread_checker_);
+}
+
+SumoServerProxy::~SumoServerProxy() {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+  Stop();
+}
+
+bool SumoServerProxy::Start(int port) {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  if (listener_) {
+    LOG(WARNING) << "sumo: MCP port already open on " << bound_port_;
+    return false;
+  }
+  if (port < 0 || port > 65535) {
+    LOG(ERROR) << "sumo: MCP port " << port << " is not a port";
+    return false;
+  }
+
+  auto listener =
+      std::make_unique<net::TCPServerSocket>(nullptr, net::NetLogSource());
+  int result = listener->ListenWithAddressAndPort(
+      "127.0.0.1", static_cast<uint16_t>(port), kBackLog);
+  if (result != net::OK) {
+    LOG(ERROR) << "sumo: MCP port failed to bind 127.0.0.1:" << port << " - "
+               << net::ErrorToString(result);
+    return false;
+  }
+
+  net::IPEndPoint local_address;
+  result = listener->GetLocalAddress(&local_address);
+  if (result != net::OK) {
+    LOG(ERROR) << "sumo: MCP port failed to read its bound port - "
+               << net::ErrorToString(result);
+    return false;
+  }
+
+  listener_ = std::move(listener);
+  bound_port_ = local_address.port();
+  StartAccept();
+
+  LOG(INFO) << "sumo: MCP port listening on 127.0.0.1:" << bound_port_;
+  return true;
+}
+
+void SumoServerProxy::Stop() {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  weak_factory_.InvalidateWeakPtrs();
+  connections_.clear();
+  pending_accept_socket_.reset();
+
+  if (listener_) {
+    LOG(INFO) << "sumo: Closing MCP port " << bound_port_;
+    listener_.reset();
+  }
+  bound_port_ = 0;
+}
+
+void SumoServerProxy::SetBackendPort(int port) {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  backend_port_ = port;
+  LOG(INFO) << "sumo: MCP port passes on to port " << port;
+}
+
+void SumoServerProxy::SetMcpKey(std::string key) {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  if (key == mcp_key_) {
+    return;
+  }
+  mcp_key_ = std::move(key);
+  // A new key ends the old one at once: no connection opened with it stays.
+  connections_.clear();
+}
+
+void SumoServerProxy::SetAgentServerKeys(std::string launch_key,
+                                         std::string mcp_port_key) {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  if (launch_key == launch_key_ && mcp_port_key == mcp_port_key_) {
+    return;
+  }
+  launch_key_ = std::move(launch_key);
+  mcp_port_key_ = std::move(mcp_port_key);
+  connections_.clear();
+}
+
+void SumoServerProxy::StartAccept() {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  if (!listener_) {
+    return;
+  }
+
+  pending_accept_socket_.reset();
+  pending_peer_address_ = net::IPEndPoint();
+  int result = listener_->Accept(
+      &pending_accept_socket_,
+      base::BindOnce(&SumoServerProxy::OnAccept, weak_factory_.GetWeakPtr()),
+      &pending_peer_address_);
+  if (result != net::ERR_IO_PENDING) {
+    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
+        FROM_HERE, base::BindOnce(&SumoServerProxy::OnAccept,
+                                  weak_factory_.GetWeakPtr(), result));
+  }
+}
+
+void SumoServerProxy::OnAccept(int result) {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  if (!listener_) {
+    return;
+  }
+
+  if (result != net::OK) {
+    LOG(ERROR) << "sumo: MCP port accept failed - "
+               << net::ErrorToString(result);
+    base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
+        FROM_HERE,
+        base::BindOnce(&SumoServerProxy::StartAccept,
+                       weak_factory_.GetWeakPtr()),
+        base::Milliseconds(100));
+    return;
+  }
+
+  std::unique_ptr<net::StreamSocket> client_socket =
+      std::move(pending_accept_socket_);
+  const net::IPEndPoint peer_address = pending_peer_address_;
+  pending_peer_address_ = net::IPEndPoint();
+
+  // The listener is on 127.0.0.1; a peer from anywhere else is refused too.
+  if (client_socket && peer_address.address().IsLoopback()) {
+    StartConnection(std::move(client_socket));
+  }
+
+  StartAccept();
+}
+
+void SumoServerProxy::StartConnection(
+    std::unique_ptr<net::StreamSocket> client_socket) {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  const int connection_id = next_connection_id_++;
+  auto connection = std::make_unique<Connection>(
+      std::move(client_socket), backend_port_, mcp_key_, launch_key_,
+      mcp_port_key_,
+      base::BindOnce(&SumoServerProxy::OnConnectionFinished,
+                     weak_factory_.GetWeakPtr(), connection_id));
+  Connection* connection_ptr = connection.get();
+  connections_[connection_id] = std::move(connection);
+  connection_ptr->Start();
+}
+
+void SumoServerProxy::OnConnectionFinished(int connection_id) {
+  DCHECK_CALLED_ON_VALID_THREAD(thread_checker_);
+
+  connections_.erase(connection_id);
+}
+
+}  // namespace sumo
