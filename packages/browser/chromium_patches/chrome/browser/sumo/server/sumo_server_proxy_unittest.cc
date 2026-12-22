diff --git a/chrome/browser/sumo/server/sumo_server_proxy_unittest.cc b/chrome/browser/sumo/server/sumo_server_proxy_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..d47cd45ae6c38db354f23c87431e82514b5dddd5
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_proxy_unittest.cc
@@ -0,0 +1,1170 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_proxy.h"
+
+#include <deque>
+#include <memory>
+#include <optional>
+#include <string>
+#include <string_view>
+#include <utility>
+
+#include "base/byte_size.h"
+#include "base/containers/span.h"
+#include "base/functional/bind.h"
+#include "base/functional/callback.h"
+#include "base/memory/ref_counted.h"
+#include "base/memory/weak_ptr.h"
+#include "base/run_loop.h"
+#include "base/strings/string_number_conversions.h"
+#include "base/synchronization/lock.h"
+#include "base/test/task_environment.h"
+#include "base/threading/thread.h"
+#include "base/time/time.h"
+#include "base/timer/timer.h"
+#include "build/build_config.h"
+#include "net/base/address_list.h"
+#include "net/base/io_buffer.h"
+#include "net/base/ip_address.h"
+#include "net/base/ip_endpoint.h"
+#include "net/base/net_errors.h"
+#include "net/base/test_completion_callback.h"
+#include "net/http/http_response_headers.h"
+#include "net/http/http_status_code.h"
+#include "net/http/http_util.h"
+#include "net/log/net_log_source.h"
+#include "net/socket/stream_socket.h"
+#include "net/socket/tcp_client_socket.h"
+#include "net/socket/tcp_server_socket.h"
+#include "net/test/embedded_test_server/embedded_test_server.h"
+#include "net/test/embedded_test_server/http_request.h"
+#include "net/test/embedded_test_server/http_response.h"
+#include "net/test/gtest_util.h"
+#include "net/traffic_annotation/network_traffic_annotation_test_helper.h"
+#include "testing/gmock/include/gmock/gmock.h"
+#include "testing/gtest/include/gtest/gtest.h"
+
+namespace sumo {
+namespace {
+
+using mcp_port::CheckRequestHead;
+using mcp_port::Verdict;
+using net::test::IsOk;
+using testing::HasSubstr;
+using testing::Not;
+
+constexpr char kServiceUnavailableResponse[] =
+    "HTTP/1.1 503 Service Unavailable\r\n"
+    "Content-Type: text/plain\r\n"
+    "Content-Length: 19\r\n"
+    "Connection: close\r\n"
+    "\r\n"
+    "Service Unavailable";
+
+// Test keys, in the real keys' forms.
+std::string McpKey() {
+  return "sumo_" + std::string(43, 'k');
+}
+std::string OtherMcpKey() {
+  return "sumo_" + std::string(43, 'o');
+}
+std::string LaunchKey() {
+  return std::string(64, 'a');
+}
+std::string PortKey() {
+  return std::string(64, 'p');
+}
+
+std::string Auth(const std::string& key = McpKey()) {
+  return "Authorization: Bearer " + key + "\r\n";
+}
+
+std::string McpGet(std::string_view extra = "") {
+  return "GET /mcp HTTP/1.1\r\n"
+         "Host: 127.0.0.1\r\n" +
+         Auth() + std::string(extra) + "\r\n";
+}
+
+class ReadResultState : public base::RefCounted<ReadResultState> {
+ public:
+  void Complete(int read_result) {
+    result = read_result;
+    done = true;
+    if (quit) {
+      quit.Run();
+    }
+  }
+
+  int result = net::ERR_IO_PENDING;
+  bool done = false;
+  base::RepeatingClosure quit;
+
+ private:
+  friend class base::RefCounted<ReadResultState>;
+  ~ReadResultState() = default;
+};
+
+std::string ResponseWithBody(std::string_view body) {
+  return "HTTP/1.1 200 OK\r\nContent-Length: " +
+         base::NumberToString(body.size()) +
+         "\r\nContent-Type: text/plain\r\n\r\n" + std::string(body);
+}
+
+char PatternByte(size_t index) {
+  return static_cast<char>('!' + (index % 90));
+}
+
+std::string MakePattern(size_t size) {
+  std::string data(size, '\0');
+  for (size_t i = 0; i < data.size(); ++i) {
+    data[i] = PatternByte(i);
+  }
+  return data;
+}
+
+testing::AssertionResult HasPattern(std::string_view data) {
+  for (size_t i = 0; i < data.size(); ++i) {
+    if (data[i] != PatternByte(i)) {
+      return testing::AssertionFailure()
+             << "byte " << i << " expected " << static_cast<int>(PatternByte(i))
+             << " got " << static_cast<int>(data[i]);
+    }
+  }
+  return testing::AssertionSuccess();
+}
+
+class TestTcpClient {
+ public:
+  TestTcpClient() = default;
+
+  TestTcpClient(const TestTcpClient&) = delete;
+  TestTcpClient& operator=(const TestTcpClient&) = delete;
+
+  int Connect(int port,
+              const net::IPAddress& address = net::IPAddress::IPv4Localhost()) {
+    socket_ = std::make_unique<net::TCPClientSocket>(
+        net::AddressList(net::IPEndPoint(address, port)), nullptr, nullptr,
+        nullptr, net::NetLogSource(), net::handles::kInvalidNetworkHandle);
+
+    net::TestCompletionCallback callback;
+    int result = socket_->Connect(callback.callback());
+    return callback.GetResult(result);
+  }
+
+  bool Write(std::string_view data) {
+    auto buffer = base::MakeRefCounted<net::DrainableIOBuffer>(
+        base::MakeRefCounted<net::StringIOBuffer>(std::string(data)),
+        data.size());
+
+    while (buffer->BytesRemaining() > 0) {
+      net::TestCompletionCallback callback;
+      int result =
+          socket_->Write(buffer.get(), buffer->BytesRemaining(),
+                         callback.callback(), TRAFFIC_ANNOTATION_FOR_TESTS);
+      result = callback.GetResult(result);
+      if (result <= 0) {
+        return false;
+      }
+      buffer->DidConsume(result);
+    }
+
+    return true;
+  }
+
+  bool ReadExact(size_t byte_count,
+                 std::string* response,
+                 base::TimeDelta timeout = base::Seconds(10)) {
+    response->clear();
+    while (response->size() < byte_count) {
+      std::string chunk;
+      int result = ReadSome(&chunk, timeout);
+      if (result <= 0) {
+        return false;
+      }
+      response->append(chunk);
+    }
+    return true;
+  }
+
+  bool ReadHttpResponse(std::string* response) {
+    response->clear();
+    while (!IsCompleteHttpResponse(*response)) {
+      std::string chunk;
+      int result = ReadSome(&chunk, base::Seconds(10));
+      if (result <= 0) {
+        return false;
+      }
+      response->append(chunk);
+    }
+    return true;
+  }
+
+  std::string ReadUntilEOF() {
+    std::string response;
+    while (socket_) {
+      std::string chunk;
+      int result = ReadSome(&chunk, base::Seconds(10));
+      if (result <= 0) {
+        return response;
+      }
+      response.append(chunk);
+    }
+    return response;
+  }
+
+  void Close() { socket_.reset(); }
+
+ private:
+  int ReadSome(std::string* chunk, base::TimeDelta timeout) {
+    auto buffer = base::MakeRefCounted<net::IOBufferWithSize>(4096);
+    auto state = base::MakeRefCounted<ReadResultState>();
+    int result =
+        socket_->Read(buffer.get(), buffer->size(),
+                      base::BindOnce(&ReadResultState::Complete, state));
+    if (result == net::ERR_IO_PENDING) {
+      base::RunLoop run_loop;
+      base::OneShotTimer timer;
+      state->quit = run_loop.QuitClosure();
+      timer.Start(FROM_HERE, timeout, run_loop.QuitClosure());
+      run_loop.Run();
+      state->quit.Reset();
+      if (!state->done) {
+        socket_.reset();
+        chunk->clear();
+        return net::ERR_TIMED_OUT;
+      }
+      result = state->result;
+    }
+    if (result > 0) {
+      chunk->assign(buffer->data(), result);
+    } else {
+      chunk->clear();
+    }
+    return result;
+  }
+
+  bool IsCompleteHttpResponse(const std::string& response) {
+    size_t end_of_headers =
+        net::HttpUtil::LocateEndOfHeaders(base::as_byte_span(response));
+    if (end_of_headers == std::string::npos) {
+      return false;
+    }
+
+    auto headers = base::MakeRefCounted<net::HttpResponseHeaders>(
+        net::HttpUtil::AssembleRawHeaders(
+            std::string_view(response.data(), end_of_headers)));
+    std::optional<base::ByteSize> content_length = headers->GetContentLength();
+    if (!content_length.has_value()) {
+      return false;
+    }
+
+    return response.size() - end_of_headers >=
+           static_cast<size_t>(content_length->InBytes());
+  }
+
+  std::unique_ptr<net::TCPClientSocket> socket_;
+};
+
+// A backend that records every byte it gets and writes what a test queues.
+class ScriptedTcpBackend {
+ public:
+  ScriptedTcpBackend() = default;
+
+  ScriptedTcpBackend(const ScriptedTcpBackend&) = delete;
+  ScriptedTcpBackend& operator=(const ScriptedTcpBackend&) = delete;
+
+  ~ScriptedTcpBackend() { Stop(); }
+
+  bool Start() {
+    server_socket_ =
+        std::make_unique<net::TCPServerSocket>(nullptr, net::NetLogSource());
+    int result = server_socket_->ListenWithAddressAndPort("127.0.0.1", 0, 1);
+    if (result != net::OK) {
+      return false;
+    }
+
+    net::IPEndPoint local_address;
+    result = server_socket_->GetLocalAddress(&local_address);
+    if (result != net::OK) {
+      return false;
+    }
+
+    port_ = local_address.port();
+    StartAccept();
+    return true;
+  }
+
+  void Stop() {
+    weak_factory_.InvalidateWeakPtrs();
+    accepted_socket_.reset();
+    pending_accept_socket_.reset();
+    server_socket_.reset();
+    read_buffer_.reset();
+    write_buffers_.clear();
+    writing_ = false;
+    close_after_writes_ = false;
+  }
+
+  bool QueueWrite(std::string data) {
+    if (!accepted_socket_) {
+      return false;
+    }
+
+    size_t data_size = data.size();
+    write_buffers_.push_back(base::MakeRefCounted<net::DrainableIOBuffer>(
+        base::MakeRefCounted<net::StringIOBuffer>(std::move(data)), data_size));
+    if (!writing_) {
+      WriteMore();
+    }
+    return true;
+  }
+
+  void CloseAfterPendingWrites() {
+    close_after_writes_ = true;
+    if (!writing_ && write_buffers_.empty()) {
+      accepted_socket_.reset();
+    }
+  }
+
+  int port() const { return port_; }
+  bool is_connected() const { return accepted_socket_ != nullptr; }
+  int accept_count() const { return accept_count_; }
+  const std::string& received_bytes() const { return received_bytes_; }
+
+ private:
+  void StartAccept() {
+    int result = server_socket_->Accept(
+        &pending_accept_socket_, base::BindOnce(&ScriptedTcpBackend::OnAccept,
+                                                weak_factory_.GetWeakPtr()));
+    if (result != net::ERR_IO_PENDING) {
+      OnAccept(result);
+    }
+  }
+
+  void OnAccept(int result) {
+    if (result != net::OK) {
+      return;
+    }
+
+    ++accept_count_;
+    accepted_socket_ = std::move(pending_accept_socket_);
+    StartRead();
+    StartAccept();  // the latest connection is the one a test talks to
+  }
+
+  void StartRead() {
+    if (!accepted_socket_) {
+      return;
+    }
+
+    read_buffer_ = base::MakeRefCounted<net::IOBufferWithSize>(4096);
+    int result =
+        accepted_socket_->Read(read_buffer_.get(), read_buffer_->size(),
+                               base::BindOnce(&ScriptedTcpBackend::OnRead,
+                                              weak_factory_.GetWeakPtr()));
+    if (result != net::ERR_IO_PENDING) {
+      OnRead(result);
+    }
+  }
+
+  void OnRead(int result) {
+    if (result <= 0) {
+      accepted_socket_.reset();
+      return;
+    }
+
+    received_bytes_.append(read_buffer_->data(), result);
+    StartRead();
+  }
+
+  void WriteMore() {
+    if (!accepted_socket_ || write_buffers_.empty()) {
+      writing_ = false;
+      if (close_after_writes_) {
+        accepted_socket_.reset();
+      }
+      return;
+    }
+
+    writing_ = true;
+    scoped_refptr<net::DrainableIOBuffer> buffer = write_buffers_.front();
+    int result =
+        accepted_socket_->Write(buffer.get(), buffer->BytesRemaining(),
+                                base::BindOnce(&ScriptedTcpBackend::OnWritten,
+                                               weak_factory_.GetWeakPtr()),
+                                TRAFFIC_ANNOTATION_FOR_TESTS);
+    if (result != net::ERR_IO_PENDING) {
+      OnWritten(result);
+    }
+  }
+
+  void OnWritten(int result) {
+    if (result <= 0) {
+      accepted_socket_.reset();
+      write_buffers_.clear();
+      writing_ = false;
+      return;
+    }
+
+    scoped_refptr<net::DrainableIOBuffer> buffer = write_buffers_.front();
+    buffer->DidConsume(result);
+    if (buffer->BytesRemaining() == 0) {
+      write_buffers_.pop_front();
+    }
+    WriteMore();
+  }
+
+  std::unique_ptr<net::TCPServerSocket> server_socket_;
+  std::unique_ptr<net::StreamSocket> pending_accept_socket_;
+  std::unique_ptr<net::StreamSocket> accepted_socket_;
+  scoped_refptr<net::IOBufferWithSize> read_buffer_;
+  std::deque<scoped_refptr<net::DrainableIOBuffer>> write_buffers_;
+  std::string received_bytes_;
+  int port_ = 0;
+  int accept_count_ = 0;
+  bool writing_ = false;
+  bool close_after_writes_ = false;
+  base::WeakPtrFactory<ScriptedTcpBackend> weak_factory_{this};
+};
+
+// A keep-alive backend: answers "first-body", then "second-body" and closes.
+class KeepAliveBackend {
+ public:
+  KeepAliveBackend() = default;
+
+  KeepAliveBackend(const KeepAliveBackend&) = delete;
+  KeepAliveBackend& operator=(const KeepAliveBackend&) = delete;
+
+  ~KeepAliveBackend() { Stop(); }
+
+  bool Start() {
+    server_socket_ =
+        std::make_unique<net::TCPServerSocket>(nullptr, net::NetLogSource());
+    int result = server_socket_->ListenWithAddressAndPort("127.0.0.1", 0, 1);
+    if (result != net::OK) {
+      return false;
+    }
+
+    net::IPEndPoint local_address;
+    result = server_socket_->GetLocalAddress(&local_address);
+    if (result != net::OK) {
+      return false;
+    }
+
+    port_ = local_address.port();
+    StartAccept();
+    return true;
+  }
+
+  void Stop() {
+    weak_factory_.InvalidateWeakPtrs();
+    accepted_socket_.reset();
+    pending_accept_socket_.reset();
+    server_socket_.reset();
+    write_buffer_.reset();
+    read_buffer_.reset();
+  }
+
+  int port() const { return port_; }
+  int request_count() const { return request_count_; }
+  const std::string& all_requests() const { return all_requests_; }
+
+ private:
+  void StartAccept() {
+    int result = server_socket_->Accept(
+        &pending_accept_socket_, base::BindOnce(&KeepAliveBackend::OnAccept,
+                                                weak_factory_.GetWeakPtr()));
+    if (result != net::ERR_IO_PENDING) {
+      OnAccept(result);
+    }
+  }
+
+  void OnAccept(int result) {
+    if (result != net::OK) {
+      return;
+    }
+
+    accepted_socket_ = std::move(pending_accept_socket_);
+    StartRead();
+  }
+
+  void StartRead() {
+    read_buffer_ = base::MakeRefCounted<net::IOBufferWithSize>(4096);
+    int result = accepted_socket_->Read(
+        read_buffer_.get(), read_buffer_->size(),
+        base::BindOnce(&KeepAliveBackend::OnRead, weak_factory_.GetWeakPtr()));
+    if (result != net::ERR_IO_PENDING) {
+      OnRead(result);
+    }
+  }
+
+  void OnRead(int result) {
+    if (result <= 0) {
+      accepted_socket_.reset();
+      return;
+    }
+
+    request_bytes_.append(read_buffer_->data(), result);
+    all_requests_.append(read_buffer_->data(), result);
+    if (request_bytes_.find("\r\n\r\n") == std::string::npos) {
+      StartRead();
+      return;
+    }
+
+    request_bytes_.clear();
+    ++request_count_;
+    const bool close_after_write = request_count_ == 2;
+    std::string response = request_count_ == 1
+                               ? ResponseWithBody("first-body")
+                               : ResponseWithBody("second-body");
+    WriteResponse(std::move(response), close_after_write);
+  }
+
+  void WriteResponse(std::string response, bool close_after_write) {
+    size_t response_size = response.size();
+    write_buffer_ = base::MakeRefCounted<net::DrainableIOBuffer>(
+        base::MakeRefCounted<net::StringIOBuffer>(std::move(response)),
+        response_size);
+    close_after_write_ = close_after_write;
+    WriteMore();
+  }
+
+  void WriteMore() {
+    int result = accepted_socket_->Write(
+        write_buffer_.get(), write_buffer_->BytesRemaining(),
+        base::BindOnce(&KeepAliveBackend::OnWritten,
+                       weak_factory_.GetWeakPtr()),
+        TRAFFIC_ANNOTATION_FOR_TESTS);
+    if (result != net::ERR_IO_PENDING) {
+      OnWritten(result);
+    }
+  }
+
+  void OnWritten(int result) {
+    if (result <= 0) {
+      accepted_socket_.reset();
+      return;
+    }
+
+    write_buffer_->DidConsume(result);
+    if (write_buffer_->BytesRemaining() > 0) {
+      WriteMore();
+      return;
+    }
+
+    write_buffer_.reset();
+    if (close_after_write_) {
+      accepted_socket_.reset();
+      return;
+    }
+
+    StartRead();
+  }
+
+  std::unique_ptr<net::TCPServerSocket> server_socket_;
+  std::unique_ptr<net::StreamSocket> pending_accept_socket_;
+  std::unique_ptr<net::StreamSocket> accepted_socket_;
+  scoped_refptr<net::IOBufferWithSize> read_buffer_;
+  scoped_refptr<net::DrainableIOBuffer> write_buffer_;
+  std::string request_bytes_;
+  std::string all_requests_;
+  int port_ = 0;
+  int request_count_ = 0;
+  bool close_after_write_ = false;
+  base::WeakPtrFactory<KeepAliveBackend> weak_factory_{this};
+};
+
+class SumoServerProxyTest : public testing::Test {
+ protected:
+  void SetUp() override {
+    ASSERT_TRUE(proxy_.Start(0));
+    proxy_.SetMcpKey(McpKey());
+    proxy_.SetAgentServerKeys(LaunchKey(), PortKey());
+  }
+
+  void TearDown() override {
+    proxy_.Stop();
+    task_environment_.RunUntilIdle();
+  }
+
+  void StartEmbeddedBackend() {
+    ASSERT_TRUE(backend_.Start());
+    proxy_.SetBackendPort(backend_.port());
+  }
+
+  int GetUnusedLocalPort() {
+    net::TCPServerSocket socket(nullptr, net::NetLogSource());
+    EXPECT_THAT(socket.ListenWithAddressAndPort("127.0.0.1", 0, 1), IsOk());
+
+    net::IPEndPoint local_address;
+    EXPECT_THAT(socket.GetLocalAddress(&local_address), IsOk());
+    return local_address.port();
+  }
+
+  template <typename Predicate>
+  bool RunUntil(Predicate predicate,
+                base::TimeDelta timeout = base::Seconds(10)) {
+    const base::TimeTicks deadline = base::TimeTicks::Now() + timeout;
+    while (!predicate()) {
+      if (base::TimeTicks::Now() >= deadline) {
+        return false;
+      }
+
+      base::RunLoop run_loop;
+      base::OneShotTimer timer;
+      timer.Start(FROM_HERE, base::Milliseconds(10), run_loop.QuitClosure());
+      run_loop.Run();
+    }
+    return true;
+  }
+
+  // Sends `request` and returns everything the port answers before it hangs
+  // up. The scripted backend shows whether anything reached it.
+  std::string Refused(std::string_view request) {
+    TestTcpClient client;
+    EXPECT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+    EXPECT_TRUE(client.Write(request));
+    return client.ReadUntilEOF();
+  }
+
+  base::test::TaskEnvironment task_environment_{
+      base::test::TaskEnvironment::MainThreadType::IO};
+  SumoServerProxy proxy_;
+  net::EmbeddedTestServer backend_;
+  base::Lock lock_;
+};
+
+// ── the head check ─────────────────────────────────────────────────────
+
+TEST(McpPortHeadTest, PassesAKeyedMcpRequestAndSwapsTheKeys) {
+  const std::string head =
+      "POST /mcp?session=1 HTTP/1.1\r\n"
+      "Host: 127.0.0.1:9000\r\n"
+      "Authorization: Bearer " +
+      McpKey() +
+      "\r\n"
+      "X-Sumo-Key: forged\r\n"
+      "x-sumo-key-proof: forged\r\n"
+      "X-Sumo-Phone-Id: forged\r\n"
+      "X-Sumo-Mcp-Port: forged\r\n"
+      "X-Sumo-Anything: forged\r\n"
+      "X-Sumo-Internal-Lease: lease-1\r\n"
+      "Content-Type: application/json\r\n"
+      "Content-Length: 12\r\n"
+      "\r\n";
+  mcp_port::CheckedHead checked =
+      CheckRequestHead(head, McpKey(), LaunchKey(), PortKey());
+  ASSERT_EQ(Verdict::kPass, checked.verdict);
+  EXPECT_EQ(12u, checked.body_length);
+  EXPECT_EQ(
+      "POST /mcp?session=1 HTTP/1.1\r\n"
+      "Host: 127.0.0.1:9000\r\n"
+      "X-Sumo-Internal-Lease: lease-1\r\n"
+      "Content-Type: application/json\r\n"
+      "Content-Length: 12\r\n"
+      "X-Sumo-Key: " +
+          LaunchKey() + "\r\nX-Sumo-Mcp-Port: " + PortKey() + "\r\n\r\n",
+      checked.forwarded_head);
+}
+
+TEST(McpPortHeadTest, TheBearerWordIsCaseInsensitive) {
+  EXPECT_EQ(Verdict::kPass,
+            CheckRequestHead("GET /mcp HTTP/1.1\r\nauthorization: bearer " +
+                                 McpKey() + "\r\n\r\n",
+                             McpKey(), LaunchKey(), PortKey())
+                .verdict);
+}
+
+TEST(McpPortHeadTest, NoKeyOrAWrongKeyIsUnauthorized) {
+  const auto verdict = [](const std::string& auth_lines,
+                          const std::string& key = McpKey()) {
+    return CheckRequestHead(
+               "GET /mcp HTTP/1.1\r\nHost: x\r\n" + auth_lines +
+                   "\r\n",
+               key, LaunchKey(), PortKey())
+        .verdict;
+  };
+  EXPECT_EQ(Verdict::kUnauthorized, verdict(""));
+  EXPECT_EQ(Verdict::kUnauthorized, verdict(Auth(OtherMcpKey())));
+  EXPECT_EQ(Verdict::kUnauthorized,
+            verdict("Authorization: " + McpKey() + "\r\n"));
+  EXPECT_EQ(Verdict::kUnauthorized,
+            verdict("Authorization: Basic " + McpKey() + "\r\n"));
+  EXPECT_EQ(Verdict::kUnauthorized,
+            verdict("Authorization: Bearer " + McpKey() + "x\r\n"));
+  EXPECT_EQ(Verdict::kUnauthorized, verdict("Authorization: Bearer \r\n"));
+  // The launch key is not the MCP key.
+  EXPECT_EQ(Verdict::kUnauthorized,
+            verdict("X-Sumo-Key: " + LaunchKey() + "\r\n"));
+  EXPECT_EQ(Verdict::kUnauthorized, verdict(Auth(LaunchKey())));
+  // With no key set, nothing passes, not even an empty one.
+  EXPECT_EQ(Verdict::kUnauthorized, verdict("Authorization: Bearer \r\n", ""));
+  EXPECT_EQ(Verdict::kUnauthorized, verdict(Auth(), ""));
+}
+
+TEST(McpPortHeadTest, OnlyMcpIsServed) {
+  const auto verdict = [](std::string_view target) {
+    return CheckRequestHead(
+               "GET " + std::string(target) + " HTTP/1.1\r\n" + Auth() +
+                   "\r\n",
+               McpKey(), LaunchKey(), PortKey())
+        .verdict;
+  };
+  EXPECT_EQ(Verdict::kPass, verdict("/mcp"));
+  EXPECT_EQ(Verdict::kPass, verdict("/mcp?x=1"));
+  for (const char* target :
+       {"/", "/health", "/chat", "/mcp/", "/mcpx", "/mcp/../health", "//mcp",
+        "/MCP", "http://127.0.0.1:9000/mcp", "/sumo-link/prove", "*"}) {
+    EXPECT_EQ(Verdict::kNotFound, verdict(target)) << target;
+  }
+}
+
+TEST(McpPortHeadTest, WithoutTheKeyEvenAWrongPathIsUnauthorized) {
+  EXPECT_EQ(Verdict::kUnauthorized,
+            CheckRequestHead("GET /health HTTP/1.1\r\n\r\n", McpKey(),
+                             LaunchKey(), PortKey())
+                .verdict);
+}
+
+TEST(McpPortHeadTest, AnythingButStrictFramingIsABadRequest) {
+  const std::string auth = Auth();
+  for (const std::string& head : {
+           // bare LF, bare CR
+           "GET /mcp HTTP/1.1\n" + auth + "\r\n",
+           "GET /mcp HTTP/1.1\r\n" + auth + "X: a\rb\r\n\r\n",
+           // a folded line
+           "GET /mcp HTTP/1.1\r\n" + auth + "X: a\r\n b\r\n\r\n",
+           "GET /mcp HTTP/1.1\r\n" + auth + "X: a\r\n\tb\r\n\r\n",
+           // two Content-Lengths, even equal ones; a bad one
+           "POST /mcp HTTP/1.1\r\n" + auth +
+               "Content-Length: 1\r\nContent-Length: 1\r\n\r\n",
+           "POST /mcp HTTP/1.1\r\n" + auth + "Content-Length: +1\r\n\r\n",
+           "POST /mcp HTTP/1.1\r\n" + auth + "Content-Length: 1 1\r\n\r\n",
+           "POST /mcp HTTP/1.1\r\n" + auth + "Content-Length: \r\n\r\n",
+           "POST /mcp HTTP/1.1\r\n" + auth +
+               "Content-Length: 1234567890123456789\r\n\r\n",
+           // Transfer-Encoding and Upgrade
+           "POST /mcp HTTP/1.1\r\n" + auth +
+               "Transfer-Encoding: chunked\r\n\r\n",
+           "GET /mcp HTTP/1.1\r\n" + auth +
+               "Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
+           // two Authorizations
+           "GET /mcp HTTP/1.1\r\n" + auth + auth + "\r\n",
+           // a space before the colon, no colon, a control character
+           "GET /mcp HTTP/1.1\r\n" + auth + "X-A : b\r\n\r\n",
+           "GET /mcp HTTP/1.1\r\n" + auth + "X-A\r\n\r\n",
+           "GET /mcp HTTP/1.1\r\n" + auth + "X-A: b\x01\r\n\r\n",
+           std::string("GET /mcp HTTP/1.1\r\n") + auth + "X-A: b" +
+               std::string(1, '\0') + "\r\n\r\n",
+           // the request line
+           "get /mcp HTTP/1.1\r\n" + auth + "\r\n",
+           "GET  /mcp HTTP/1.1\r\n" + auth + "\r\n",
+           "GET /mcp HTTP/2\r\n" + auth + "\r\n",
+           "GET /mcp\r\n" + auth + "\r\n",
+           // not a whole head
+           "GET /mcp HTTP/1.1\r\n" + auth,
+       }) {
+    EXPECT_EQ(Verdict::kBadRequest,
+              CheckRequestHead(head, McpKey(), LaunchKey(), PortKey()).verdict)
+        << head;
+  }
+}
+
+// ── the port ───────────────────────────────────────────────────────────
+
+TEST(SumoServerProxyThreadingTest,
+     StartsOnIoThreadAfterConstructionOnAnotherThread) {
+  base::test::TaskEnvironment task_environment{
+      base::test::TaskEnvironment::MainThreadType::IO};
+  base::Thread construction_thread("proxy_construction_thread");
+  ASSERT_TRUE(construction_thread.Start());
+
+  std::unique_ptr<SumoServerProxy> proxy;
+  base::RunLoop run_loop;
+  construction_thread.task_runner()->PostTask(
+      FROM_HERE, base::BindOnce(
+                     [](std::unique_ptr<SumoServerProxy>* proxy,
+                        base::OnceClosure done) {
+                       *proxy = std::make_unique<SumoServerProxy>();
+                       std::move(done).Run();
+                     },
+                     &proxy, run_loop.QuitClosure()));
+  run_loop.Run();
+  construction_thread.Stop();
+
+  ASSERT_TRUE(proxy);
+  ASSERT_TRUE(proxy->Start(0));
+  EXPECT_GT(proxy->GetPort(), 0);
+  proxy->Stop();
+}
+
+TEST_F(SumoServerProxyTest, StartWithZeroPortBindsEphemeralPort) {
+  EXPECT_GT(proxy_.GetPort(), 0);
+}
+
+#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_WIN)
+// 127.0.0.2 reaches this computer too; a port bound to 0.0.0.0 would answer
+// it (and every other address of the computer). Only 127.0.0.1 answers.
+TEST_F(SumoServerProxyTest, ListensOn127001Only) {
+  TestTcpClient client;
+  net::IPAddress other_loopback(127, 0, 0, 2);
+  EXPECT_NE(net::OK, client.Connect(proxy_.GetPort(), other_loopback));
+}
+#endif
+
+TEST_F(SumoServerProxyTest, KeyedMcpRequestReachesTheAgentServer) {
+  std::string received;
+  backend_.RegisterRequestHandler(base::BindRepeating(
+      [](base::Lock* lock, std::string* received,
+         const net::test_server::HttpRequest& request)
+          -> std::unique_ptr<net::test_server::HttpResponse> {
+        if (request.relative_url != "/mcp") {
+          return nullptr;
+        }
+        {
+          base::AutoLock auto_lock(*lock);
+          const auto header = [&](const char* name) {
+            auto it = request.headers.find(name);
+            return it == request.headers.end() ? std::string("-")
+                                               : it->second;
+          };
+          *received = header("x-custom-foo") + "|" + header("X-Sumo-Key") +
+                      "|" + header("X-Sumo-Mcp-Port") + "|" +
+                      header("Authorization") + "|" + request.content;
+        }
+
+        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
+        response->set_code(net::HTTP_CREATED);
+        response->set_content_type("text/plain");
+        response->set_content("mcp-body");
+        response->AddCustomHeader("X-Backend-Header", "mcp-value");
+        return response;
+      },
+      &lock_, &received));
+  StartEmbeddedBackend();
+
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(
+      client.Write("POST /mcp HTTP/1.1\r\n"
+                   "Host: 127.0.0.1\r\n"
+                   "x-custom-foo: bar\r\n" +
+                   Auth() +
+                   "Content-Type: application/json\r\n"
+                   "Content-Length: 23\r\n"
+                   "Connection: close\r\n"
+                   "\r\n"
+                   "{\"jsonrpc\":\"2.0\",\"x\":1}"));
+
+  EXPECT_EQ(
+      "HTTP/1.1 201 Created\r\n"
+      "Connection: close\r\n"
+      "Content-Length: 8\r\n"
+      "Content-Type: text/plain\r\n"
+      "X-Backend-Header: mcp-value\r\n"
+      "\r\n"
+      "mcp-body",
+      client.ReadUntilEOF());
+
+  base::AutoLock auto_lock(lock_);
+  EXPECT_EQ("bar|" + LaunchKey() + "|" + PortKey() +
+                "|-|{\"jsonrpc\":\"2.0\",\"x\":1}",
+            received);
+}
+
+TEST_F(SumoServerProxyTest, WithoutTheKeyNothingReachesTheAgentServer) {
+  ScriptedTcpBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  for (const std::string& request : {
+           std::string("GET /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"),
+           "GET /mcp HTTP/1.1\r\n" + Auth(OtherMcpKey()) + "\r\n",
+           std::string("GET /health HTTP/1.1\r\n\r\n"),
+           "POST /mcp HTTP/1.1\r\nX-Sumo-Key: " + LaunchKey() +
+               "\r\nContent-Length: 2\r\n\r\n{}",
+       }) {
+    const std::string answer = Refused(request);
+    EXPECT_THAT(answer, HasSubstr("HTTP/1.1 401 Unauthorized\r\n")) << request;
+    EXPECT_THAT(answer, HasSubstr("WWW-Authenticate: Bearer")) << request;
+  }
+  task_environment_.RunUntilIdle();
+  EXPECT_EQ(0, backend.accept_count());
+  EXPECT_EQ("", backend.received_bytes());
+}
+
+TEST_F(SumoServerProxyTest, WithTheKeyOnlyMcpIsServed) {
+  ScriptedTcpBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  for (const char* path : {"/health", "/chat", "/sumo-link/prove", "/"}) {
+    const std::string answer = Refused(
+        "GET " + std::string(path) + " HTTP/1.1\r\n" + Auth() + "\r\n");
+    EXPECT_THAT(answer, HasSubstr("HTTP/1.1 404 Not Found\r\n")) << path;
+  }
+  EXPECT_EQ(0, backend.accept_count());
+}
+
+TEST_F(SumoServerProxyTest, BadFramingIsRefusedBeforeTheAgentServer) {
+  ScriptedTcpBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  EXPECT_THAT(Refused("POST /mcp HTTP/1.1\r\n" + Auth() +
+                          "Transfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n"
+                          "\r\n"),
+              HasSubstr("HTTP/1.1 400 Bad Request\r\n"));
+  EXPECT_THAT(Refused("GET /mcp HTTP/1.1\r\n" + Auth() +
+                          "Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n"),
+              HasSubstr("HTTP/1.1 400 Bad Request\r\n"));
+  // Bare line ends are refused at once, before a blank line comes.
+  EXPECT_THAT(Refused("GET /mcp HTTP/1.1\n" + Auth() + "\n"),
+              HasSubstr("HTTP/1.1 400 Bad Request\r\n"));
+  EXPECT_THAT(Refused("GET /mcp HTTP/1.1\r\nX: a\rb"),
+              HasSubstr("HTTP/1.1 400 Bad Request\r\n"));
+  EXPECT_THAT(
+      Refused("GET /mcp HTTP/1.1\r\nX-Big: " +
+                  std::string(mcp_port::kMaxHeadBytes + 16, 'x')),
+      HasSubstr("HTTP/1.1 400 Bad Request\r\n"));
+  EXPECT_EQ(0, backend.accept_count());
+}
+
+TEST_F(SumoServerProxyTest, EveryRequestOnAConnectionNeedsTheKey) {
+  KeepAliveBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write(McpGet("Connection: keep-alive\r\n")));
+  std::string first_response;
+  ASSERT_TRUE(client.ReadHttpResponse(&first_response));
+  EXPECT_THAT(first_response, HasSubstr("first-body"));
+
+  // The same open connection, a second request without the key.
+  ASSERT_TRUE(client.Write("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"));
+  const std::string second = client.ReadUntilEOF();
+  EXPECT_THAT(second, HasSubstr("HTTP/1.1 401 Unauthorized\r\n"));
+  EXPECT_THAT(second, Not(HasSubstr("second-body")));
+
+  task_environment_.RunUntilIdle();
+  EXPECT_EQ(1, backend.request_count());
+  EXPECT_THAT(backend.all_requests(), Not(HasSubstr("/health")));
+}
+
+TEST_F(SumoServerProxyTest, ARequestHiddenInABodyIsNotPassedOn) {
+  ScriptedTcpBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  // The body is exactly its Content-Length; what follows is a new request,
+  // and it has no key.
+  const std::string smuggled = "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write("POST /mcp HTTP/1.1\r\n" + Auth() +
+                           "Content-Length: 2\r\n\r\n{}" + smuggled));
+  EXPECT_THAT(client.ReadUntilEOF(),
+              HasSubstr("HTTP/1.1 401 Unauthorized\r\n"));
+  task_environment_.RunUntilIdle();
+  EXPECT_THAT(backend.received_bytes(), Not(HasSubstr("/health")));
+}
+
+TEST_F(SumoServerProxyTest, TwoKeyedRequestsOnOneConnectionBothPass) {
+  KeepAliveBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write(McpGet("Connection: keep-alive\r\n")));
+  std::string first_response;
+  ASSERT_TRUE(client.ReadHttpResponse(&first_response));
+  EXPECT_THAT(first_response, HasSubstr("first-body"));
+
+  ASSERT_TRUE(client.Write(McpGet("Connection: close\r\n")));
+  std::string second_response;
+  ASSERT_TRUE(client.ReadHttpResponse(&second_response));
+  EXPECT_THAT(second_response, HasSubstr("second-body"));
+  EXPECT_EQ(2, backend.request_count());
+}
+
+TEST_F(SumoServerProxyTest, ANewKeyEndsTheOldOneAtOnce) {
+  ScriptedTcpBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  // An open stream with the old key.
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write(McpGet("Accept: text/event-stream\r\n")));
+  ASSERT_TRUE(RunUntil([&] {
+    return backend.received_bytes().find("\r\n\r\n") != std::string::npos;
+  }));
+  const std::string first =
+      "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n"
+      "data: first\n\n";
+  ASSERT_TRUE(backend.QueueWrite(first));
+  std::string observed_first;
+  ASSERT_TRUE(client.ReadExact(first.size(), &observed_first));
+  ASSERT_EQ(1u, proxy_.GetConnectionCountForTesting());
+
+  proxy_.SetMcpKey(OtherMcpKey());
+  EXPECT_EQ(0u, proxy_.GetConnectionCountForTesting());
+  EXPECT_EQ("", client.ReadUntilEOF());
+
+  EXPECT_THAT(Refused(McpGet()),
+              HasSubstr("HTTP/1.1 401 Unauthorized\r\n"));
+
+  TestTcpClient new_client;
+  ASSERT_THAT(new_client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(new_client.Write("GET /mcp HTTP/1.1\r\n" + Auth(OtherMcpKey()) +
+                               "X-New: yes\r\n\r\n"));
+  EXPECT_TRUE(RunUntil([&] {
+    return backend.received_bytes().find("X-New: yes") != std::string::npos;
+  }));
+}
+
+TEST_F(SumoServerProxyTest, NoBackendConfiguredReturnsServiceUnavailable) {
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write(McpGet("Connection: close\r\n")));
+  EXPECT_EQ(kServiceUnavailableResponse, client.ReadUntilEOF());
+}
+
+TEST_F(SumoServerProxyTest, BackendConnectFailureReturnsServiceUnavailable) {
+  proxy_.SetBackendPort(GetUnusedLocalPort());
+
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write(McpGet("Connection: close\r\n")));
+  EXPECT_EQ(kServiceUnavailableResponse, client.ReadUntilEOF());
+}
+
+TEST_F(SumoServerProxyTest, StreamsPartialResponseBeforeBackendCloses) {
+  ScriptedTcpBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write(McpGet("Accept: text/event-stream\r\n")));
+  ASSERT_TRUE(RunUntil([&] {
+    return backend.received_bytes().find("\r\n\r\n") != std::string::npos;
+  }));
+
+  const std::string first =
+      "HTTP/1.1 200 OK\r\n"
+      "Content-Type: text/event-stream\r\n"
+      "\r\n"
+      "data: first\n\n";
+  ASSERT_TRUE(backend.QueueWrite(first));
+
+  std::string observed_first;
+  ASSERT_TRUE(client.ReadExact(first.size(), &observed_first));
+  EXPECT_EQ(first, observed_first);
+  EXPECT_TRUE(backend.is_connected());
+  EXPECT_EQ(1u, proxy_.GetConnectionCountForTesting());
+
+  const std::string rest = "data: second\n\n";
+  ASSERT_TRUE(backend.QueueWrite(rest));
+  backend.CloseAfterPendingWrites();
+
+  std::string observed_rest;
+  ASSERT_TRUE(client.ReadExact(rest.size(), &observed_rest));
+  EXPECT_EQ(rest, observed_rest);
+  EXPECT_EQ("", client.ReadUntilEOF());
+}
+
+TEST_F(SumoServerProxyTest, LargeRequestAndResponseRoundTripByteIntact) {
+  constexpr size_t kLargeBodySize = 6 * 1024 * 1024 + 137;
+
+  ScriptedTcpBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  const std::string body = MakePattern(kLargeBodySize);
+  const std::string length =
+      "Content-Length: " + base::NumberToString(body.size()) + "\r\n";
+  const std::string sent_head = "POST /mcp HTTP/1.1\r\nHost: large.test\r\n" +
+                                Auth() +
+                                "Content-Type: application/octet-stream\r\n" +
+                                length + "\r\n";
+  const std::string passed_head =
+      "POST /mcp HTTP/1.1\r\nHost: large.test\r\n"
+      "Content-Type: application/octet-stream\r\n" +
+      length + "X-Sumo-Key: " + LaunchKey() + "\r\nX-Sumo-Mcp-Port: " +
+      PortKey() + "\r\n\r\n";
+
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write(sent_head + body));
+  ASSERT_TRUE(RunUntil(
+      [&] {
+        return backend.received_bytes().size() >=
+               passed_head.size() + body.size();
+      },
+      base::Seconds(30)));
+
+  const std::string& received = backend.received_bytes();
+  ASSERT_EQ(passed_head.size() + body.size(), received.size());
+  EXPECT_EQ(passed_head, received.substr(0, passed_head.size()));
+  EXPECT_TRUE(HasPattern(
+      std::string_view(received).substr(passed_head.size(), body.size())));
+
+  const std::string response_headers =
+      "HTTP/1.1 200 OK\r\n"
+      "Content-Type: application/octet-stream\r\n"
+      "Content-Length: " +
+      base::NumberToString(body.size()) +
+      "\r\n"
+      "Connection: close\r\n"
+      "\r\n";
+  ASSERT_TRUE(backend.QueueWrite(response_headers + body));
+  backend.CloseAfterPendingWrites();
+
+  std::string response;
+  ASSERT_TRUE(client.ReadExact(response_headers.size() + body.size(), &response,
+                               base::Seconds(30)));
+  ASSERT_GE(response.size(), response_headers.size());
+  EXPECT_EQ(response_headers, response.substr(0, response_headers.size()));
+  EXPECT_TRUE(HasPattern(
+      std::string_view(response).substr(response_headers.size(), body.size())));
+  EXPECT_EQ("", client.ReadUntilEOF());
+}
+
+TEST_F(SumoServerProxyTest, ClientDisconnectMidStreamTearsDownConnection) {
+  ScriptedTcpBackend backend;
+  ASSERT_TRUE(backend.Start());
+  proxy_.SetBackendPort(backend.port());
+
+  TestTcpClient client;
+  ASSERT_THAT(client.Connect(proxy_.GetPort()), IsOk());
+  ASSERT_TRUE(client.Write(McpGet()));
+  ASSERT_TRUE(RunUntil([&] {
+    return backend.received_bytes().find("\r\n\r\n") != std::string::npos;
+  }));
+
+  const std::string partial =
+      "HTTP/1.1 200 OK\r\n"
+      "Content-Type: text/plain\r\n"
+      "\r\n"
+      "partial";
+  ASSERT_TRUE(backend.QueueWrite(partial));
+
+  std::string observed_partial;
+  ASSERT_TRUE(client.ReadExact(partial.size(), &observed_partial));
+  EXPECT_EQ(partial, observed_partial);
+  ASSERT_EQ(1u, proxy_.GetConnectionCountForTesting());
+  ASSERT_TRUE(backend.is_connected());
+
+  client.Close();
+  EXPECT_TRUE(
+      RunUntil([&] { return proxy_.GetConnectionCountForTesting() == 0; }));
+}
+
+}  // namespace
+}  // namespace sumo
