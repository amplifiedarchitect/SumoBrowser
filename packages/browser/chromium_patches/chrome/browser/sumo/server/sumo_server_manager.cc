diff --git a/chrome/browser/sumo/server/sumo_server_manager.cc b/chrome/browser/sumo/server/sumo_server_manager.cc
new file mode 100644
index 0000000000000000000000000000000000000000..aca5f2c76b9fdb6c34b14b81e724c3a945ae983e
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_manager.cc
@@ -0,0 +1,1679 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_manager.h"
+
+#include <optional>
+#include <set>
+#include <string>
+#include <string_view>
+
+#include "base/check.h"
+#include "base/command_line.h"
+#include "base/files/file_path.h"
+#include "base/files/file_util.h"
+#include "base/functional/callback_helpers.h"
+#include "base/json/json_reader.h"
+#include "base/logging.h"
+#include "base/path_service.h"
+#include "base/rand_util.h"
+#include "base/strings/strcat.h"
+#include "base/strings/string_number_conversions.h"
+#include "base/system/sys_info.h"
+#include "base/task/sequenced_task_runner.h"
+#include "base/task/thread_pool.h"
+#include "base/threading/thread_restrictions.h"
+#include "build/build_config.h"
+#include "chrome/browser/browser_process.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "chrome/browser/sumo/core/sumo_launch_keys.h"
+#include "chrome/browser/sumo/core/sumo_product_state.h"
+#include "chrome/browser/sumo/core/sumo_switches.h"
+#include "chrome/browser/sumo/server/sumo_database_key.h"
+#include "chrome/browser/sumo/server/sumo_port_finder.h"
+#include "chrome/browser/sumo/server/sumo_server_config.h"
+#include "chrome/browser/sumo/server/sumo_server_constants.h"
+#include "chrome/browser/sumo/server/sumo_server_prefs.h"
+#include "chrome/browser/sumo/server/sumo_server_proxy.h"
+#include "chrome/browser/sumo/server/sumo_server_updater.h"
+#include "chrome/browser/sumo/server/sumo_server_utils.h"
+#include "chrome/browser/sumo/server/health_checker.h"
+#include "chrome/browser/sumo/server/health_checker_impl.h"
+#include "chrome/browser/sumo/server/process_controller.h"
+#include "chrome/browser/sumo/server/process_controller_impl.h"
+#include "chrome/browser/sumo/server/server_state_store.h"
+#include "chrome/browser/sumo/server/server_state_store_impl.h"
+#include "chrome/browser/sumo/server/server_updater.h"
+#include "chrome/browser/net/system_network_context_manager.h"
+#include "chrome/common/chrome_paths.h"
+#include "components/os_crypt/async/browser/os_crypt_async.h"
+#include "components/os_crypt/async/common/encryptor.h"
+#include "components/prefs/pref_change_registrar.h"
+#include "components/prefs/pref_service.h"
+#include "components/version_info/version_info.h"
+#include "content/public/browser/browser_thread.h"
+#include "content/public/browser/devtools_agent_host.h"
+#include "content/public/browser/devtools_socket_factory.h"
+#include "content/public/common/content_switches.h"
+#include "net/base/address_family.h"
+#include "net/base/ip_address.h"
+#include "net/base/ip_endpoint.h"
+#include "net/base/net_errors.h"
+#include "net/base/port_util.h"
+#include "net/log/net_log_source.h"
+#include "net/socket/tcp_server_socket.h"
+#include "net/socket/tcp_socket.h"
+#include "net/traffic_annotation/network_traffic_annotation.h"
+#include "services/network/public/cpp/resource_request.h"
+#include "services/network/public/cpp/simple_url_loader.h"
+
+#if BUILDFLAG(IS_POSIX)
+#include <errno.h>
+#include <signal.h>
+#endif
+
+namespace {
+
+// A launch reply may be discarded after the browser's UI loop has stopped.
+// Keep child ownership in the reply itself until the manager adopts it, rather
+// than relying on a callback (or another UI task) to clean up a cancelled
+// launch.
+struct PendingServerLaunch {
+  sumo::LaunchResult result;
+
+  ~PendingServerLaunch() {
+    if (!result.process.IsValid()) {
+      return;
+    }
+#if BUILDFLAG(IS_POSIX)
+    kill(result.process.Pid(), SIGKILL);
+#else
+    result.process.Terminate(-1, false);
+#endif
+    int exit_code = 0;
+    result.process.WaitForExitWithTimeout(base::TimeDelta(), &exit_code);
+  }
+};
+
+constexpr int kBackLog = 10;
+
+constexpr base::TimeDelta kHealthCheckInterval = base::Seconds(30);
+constexpr base::TimeDelta kProcessCheckInterval = base::Seconds(5);
+constexpr base::TimeDelta kActivationRetryInterval = base::Seconds(30);
+constexpr base::TimeDelta kStartupHealthRetryInterval = base::Seconds(1);
+
+net::NetworkTrafficAnnotationTag GetStatusTrafficAnnotation() {
+  return net::DefineNetworkTrafficAnnotation("sumo_server_status", R"(
+    semantics {
+      sender: "Sumo Server Manager"
+      description:
+        "Checks whether the local server is idle before activating a prepared "
+        "update. Deferred updates are retried without another download."
+      trigger: "When a prepared update exists, then every 30 seconds until idle."
+      data: "No user data sent, just an HTTP GET to localhost."
+      destination: LOCAL
+    }
+    policy {
+      cookies_allowed: NO
+      setting: "Disabled when the managed server is disabled."
+      policy_exception_justification:
+        "Internal coordination to avoid interrupting active server requests."
+    })");
+}
+
+// Supervision policy
+// -----------------
+// Any failure of the launched installation is a strike: an exit we did not
+// cause, no health before kStartupGracePeriod, a failed launch, or
+// kMaxConsecutiveHealthCheckFailures missed checks. A strike relaunches the
+// same installation at once. After kMaxStrikes, supervision switches:
+//
+//   downloaded --(reject for this session, files kept)--> bundled
+//   bundled ----(readmit the download, if any)----------> downloaded
+//
+// Strikes reset only once a server has passed every health check for
+// kStableWindow, so one that passes a check and then crashes or hangs still
+// builds toward a fallback. A newly activated version starts fresh. When
+// every installation has run out of strikes in a row, the next relaunch waits
+// kFailedCycleDelay so broken binaries cannot spin. Supervision never gives up,
+// and the updater runs independently of health, so a newer download can rescue
+// an install where nothing local can serve (e.g. a bundled server too old for
+// data a rejected build already migrated).
+
+// Bounds startup from launch to first passing health check.
+constexpr base::TimeDelta kStartupGracePeriod = base::Seconds(30);
+// Missed checks in a row before a running server takes a strike.
+constexpr int kMaxConsecutiveHealthCheckFailures = 3;
+// Strikes an installation may take before supervision switches installation.
+constexpr int kMaxStrikes = 3;
+// How long a server must pass every health check before strikes are forgiven.
+constexpr base::TimeDelta kStableWindow = base::Seconds(30);
+// Pause before retrying once every installation has failed in a row.
+constexpr base::TimeDelta kFailedCycleDelay = base::Seconds(30);
+
+constexpr int kExitCodePortConflict = 2;
+
+std::string VersionString(const base::Version& version) {
+  return version.IsValid() ? version.GetString() : "unknown";
+}
+
+std::string Describe(const sumo::ServerInstallation& installation) {
+  return base::StrCat({installation.downloaded ? "downloaded " : "bundled ",
+                       VersionString(installation.version)});
+}
+
+int GetPortOverrideFromCommandLine(base::CommandLine* command_line,
+                                   const char* switch_name,
+                                   const char* port_name) {
+  if (!command_line->HasSwitch(switch_name)) {
+    return 0;
+  }
+
+  std::string port_str = command_line->GetSwitchValueASCII(switch_name);
+  int port = 0;
+
+  if (!base::StringToInt(port_str, &port) || !net::IsPortValid(port) ||
+      port <= 0) {
+    LOG(WARNING) << "sumo: Invalid " << port_name
+                 << " specified on command line: " << port_str
+                 << " (must be 1-65535)";
+    return 0;
+  }
+
+  if (net::IsWellKnownPort(port)) {
+    LOG(WARNING) << "sumo: " << port_name << " " << port
+                 << " is well-known (0-1023) and may require elevated "
+                    "privileges";
+  }
+  if (!net::IsPortAllowedForScheme(port, "http")) {
+    LOG(WARNING) << "sumo: " << port_name << " " << port
+                 << " is restricted by Chromium (may interfere with system "
+                    "services)";
+  }
+
+  LOG(INFO) << "sumo: " << port_name
+            << " overridden via command line: " << port;
+  return port;
+}
+
+// Sumo: the port Chromium serves DevTools on when launched with
+// --remote-debugging-port=N (N > 0), else 0. Chromium runs one remote
+// debugging server, so the managed CDP server is skipped and the sidecar
+// must use this one; CDP serves several clients, so the sidecar and the
+// automation client (e.g. an agent framework driving CDP) share it.
+int RemoteDebuggingPort(const base::CommandLine* command_line) {
+  int port = 0;
+  if (!command_line->HasSwitch(::switches::kRemoteDebuggingPort) ||
+      !base::StringToInt(command_line->GetSwitchValueASCII(
+                             ::switches::kRemoteDebuggingPort),
+                         &port)) {
+    return 0;
+  }
+  return port > 0 && port <= 65535 ? port : 0;
+}
+
+class CDPServerSocketFactory : public content::DevToolsSocketFactory {
+ public:
+  explicit CDPServerSocketFactory(uint16_t port) : port_(port) {}
+
+  CDPServerSocketFactory(const CDPServerSocketFactory&) = delete;
+  CDPServerSocketFactory& operator=(const CDPServerSocketFactory&) = delete;
+
+ private:
+  std::unique_ptr<net::ServerSocket> CreateLocalHostServerSocket(int port) {
+    std::unique_ptr<net::ServerSocket> socket(
+        new net::TCPServerSocket(nullptr, net::NetLogSource()));
+    if (socket->ListenWithAddressAndPort("127.0.0.1", port, kBackLog) ==
+        net::OK) {
+      return socket;
+    }
+    if (socket->ListenWithAddressAndPort("::1", port, kBackLog) == net::OK) {
+      return socket;
+    }
+    return nullptr;
+  }
+
+  std::unique_ptr<net::ServerSocket> CreateForHttpServer() override {
+    return CreateLocalHostServerSocket(port_);
+  }
+
+  std::unique_ptr<net::ServerSocket> CreateForTethering(
+      std::string* name) override {
+    return nullptr;
+  }
+
+  uint16_t port_;
+};
+
+}  // namespace
+
+namespace sumo {
+
+// static
+SumoServerManager* SumoServerManager::GetInstance() {
+  static base::NoDestructor<SumoServerManager> instance;
+  return instance.get();
+}
+
+SumoServerManager::SumoServerManager()
+    : process_controller_(std::make_unique<ProcessControllerImpl>()),
+      state_store_(std::make_unique<ServerStateStoreImpl>()),
+      health_checker_(std::make_unique<HealthCheckerImpl>()),
+      local_state_(g_browser_process ? g_browser_process->local_state()
+                                     : nullptr) {}
+
+SumoServerManager::SumoServerManager(
+    std::unique_ptr<ProcessController> process_controller,
+    std::unique_ptr<ServerStateStore> state_store,
+    std::unique_ptr<HealthChecker> health_checker,
+    std::unique_ptr<ServerUpdater> updater,
+    PrefService* local_state)
+    : process_controller_(std::move(process_controller)),
+      state_store_(std::move(state_store)),
+      health_checker_(std::move(health_checker)),
+      local_state_(local_state),
+      updater_(std::move(updater)) {}
+
+SumoServerManager::~SumoServerManager() {
+  Shutdown();
+}
+
+bool SumoServerManager::AcquireLock() {
+  base::ScopedAllowBlocking allow_blocking;
+
+  base::FilePath exec_dir = GetSumoExecutionDir();
+  if (exec_dir.empty()) {
+    LOG(ERROR) << "sumo: Failed to resolve execution directory for lock";
+    return false;
+  }
+
+  base::FilePath lock_path = exec_dir.Append(FILE_PATH_LITERAL("server.lock"));
+
+  lock_file_ =
+      base::File(lock_path, base::File::FLAG_OPEN_ALWAYS |
+                                base::File::FLAG_READ | base::File::FLAG_WRITE);
+
+  if (!lock_file_.IsValid()) {
+    LOG(ERROR) << "sumo: Failed to open lock file: " << lock_path;
+    return false;
+  }
+
+  base::File::Error lock_error =
+      lock_file_.Lock(base::File::LockMode::kExclusive);
+  if (lock_error != base::File::FILE_OK) {
+    LOG(INFO) << "sumo: Server already running in another Chrome process "
+              << "(lock file: " << lock_path << ")";
+    lock_file_.Close();
+    return false;
+  }
+
+  LOG(INFO) << "sumo: Acquired exclusive lock on " << lock_path;
+  return true;
+}
+
+bool SumoServerManager::RecoverFromOrphan() {
+  base::ScopedAllowBlocking allow_blocking;
+
+  std::optional<server_utils::ServerState> state = state_store_->Read();
+  if (!state) {
+    LOG(INFO) << "sumo: No orphan state file found";
+    return false;
+  }
+
+  LOG(INFO) << "sumo: Found state file - PID: " << state->pid
+            << ", creation_time: " << state->creation_time;
+
+  if (!server_utils::ProcessExists(state->pid)) {
+    LOG(INFO) << "sumo: Process " << state->pid << " no longer exists";
+    state_store_->Delete();
+    return false;
+  }
+
+  std::optional<int64_t> actual_creation_time =
+      server_utils::GetProcessCreationTime(state->pid);
+  if (!actual_creation_time) {
+    LOG(WARNING) << "sumo: Could not get creation time for PID "
+                 << state->pid;
+    state_store_->Delete();
+    return false;
+  }
+
+  if (*actual_creation_time != state->creation_time) {
+    LOG(INFO) << "sumo: PID " << state->pid << " was reused "
+              << "(expected creation_time: " << state->creation_time
+              << ", actual: " << *actual_creation_time << ")";
+    state_store_->Delete();
+    return false;
+  }
+
+  LOG(INFO) << "sumo: Killing orphan server (PID: " << state->pid << ")";
+  constexpr base::TimeDelta kGracefulTimeout = base::Seconds(2);
+  bool killed = server_utils::KillProcess(state->pid, kGracefulTimeout);
+
+  if (killed) {
+    LOG(INFO) << "sumo: Orphan server killed successfully";
+  } else {
+    LOG(WARNING)
+        << "sumo: Failed to kill orphan server, proceeding anyway";
+  }
+
+  state_store_->Delete();
+  return killed;
+}
+
+void SumoServerManager::LoadPortsFromPrefs() {
+  if (!local_state_) {
+    ports_.cdp = sumo_server::kDefaultCDPPort;
+    ports_.proxy = sumo_server::kDefaultProxyPort;
+    ports_.server = sumo_server::kDefaultServerPort;
+    return;
+  }
+
+  ports_.cdp = local_state_->GetInteger(sumo_server::kCDPServerPort);
+  if (ports_.cdp <= 0) {
+    ports_.cdp = sumo_server::kDefaultCDPPort;
+  }
+
+  // Migration: read old kMCPServerPort into proxy if kProxyPort not yet set
+  int proxy_port = local_state_->GetInteger(sumo_server::kProxyPort);
+  if (proxy_port <= 0) {
+    int old_mcp = local_state_->GetInteger(sumo_server::kMCPServerPort);
+    if (old_mcp > 0) {
+      proxy_port = old_mcp;
+      LOG(INFO) << "sumo: Migrated old MCP port " << old_mcp
+                << " to proxy port";
+    } else {
+      proxy_port = sumo_server::kDefaultProxyPort;
+    }
+  }
+  ports_.proxy = proxy_port;
+
+  ports_.server = local_state_->GetInteger(sumo_server::kServerPort);
+  if (ports_.server <= 0) {
+    ports_.server = sumo_server::kDefaultServerPort;
+  }
+
+  LOG(INFO) << "sumo: Loaded ports from prefs - " << ports_.DebugString();
+}
+
+void SumoServerManager::SetupPrefObservers() {
+  if (!local_state_ || pref_change_registrar_) {
+    return;
+  }
+
+  pref_change_registrar_ = std::make_unique<PrefChangeRegistrar>();
+  pref_change_registrar_->Init(local_state_);
+  pref_change_registrar_->Add(
+      sumo_server::kMCPKey,
+      base::BindRepeating(&SumoServerManager::OnMcpKeyChanged,
+                          base::Unretained(this)));
+  pref_change_registrar_->Add(
+      sumo_server::kRestartServerRequested,
+      base::BindRepeating(
+          &SumoServerManager::OnRestartServerRequestedChanged,
+          base::Unretained(this)));
+  pref_change_registrar_->Add(
+      sumo_server::kProxyPort,
+      base::BindRepeating(&SumoServerManager::OnProxyPortChanged,
+                          base::Unretained(this)));
+}
+
+void SumoServerManager::ResolvePortsForStartup() {
+  base::CommandLine* command_line = base::CommandLine::ForCurrentProcess();
+  std::set<int> assigned_ports;
+
+  // Skip FindAvailablePort for CLI-overridden ports; trust the developer.
+  bool cdp_fixed = command_line->HasSwitch(sumo::kCDPPort) ||
+                   RemoteDebuggingPort(command_line) > 0;
+  bool proxy_fixed = command_line->HasSwitch(sumo::kProxyPort);
+  bool server_fixed = command_line->HasSwitch(sumo::kServerPort);
+
+  if (cdp_fixed) {
+    assigned_ports.insert(ports_.cdp);
+  } else {
+    ports_.cdp = server_utils::FindAvailablePort(ports_.cdp, assigned_ports);
+    assigned_ports.insert(ports_.cdp);
+  }
+
+  if (proxy_fixed) {
+    assigned_ports.insert(ports_.proxy);
+  } else {
+    ports_.proxy = server_utils::FindAvailablePort(ports_.proxy, assigned_ports,
+                                                   /*allow_reuse=*/true);
+    assigned_ports.insert(ports_.proxy);
+  }
+
+  if (server_fixed) {
+    assigned_ports.insert(ports_.server);
+  } else {
+    ports_.server = server_utils::FindAvailablePort(
+        sumo_server::kDefaultServerPort, assigned_ports);
+    assigned_ports.insert(ports_.server);
+  }
+
+  LOG(INFO) << "sumo: Resolved ports for startup - "
+            << ports_.DebugString();
+}
+
+void SumoServerManager::ApplyCommandLineOverrides() {
+  base::CommandLine* command_line = base::CommandLine::ForCurrentProcess();
+
+  int cdp_override = GetPortOverrideFromCommandLine(
+      command_line, sumo::kCDPPort, "CDP port");
+  if (cdp_override > 0) {
+    ports_.cdp = cdp_override;
+  }
+  // Sumo: point the sidecar at the DevTools server Chromium actually runs.
+  if (int remote_debugging_port = RemoteDebuggingPort(command_line);
+      remote_debugging_port > 0) {
+    ports_.cdp = remote_debugging_port;
+  }
+
+  int proxy_override = GetPortOverrideFromCommandLine(
+      command_line, sumo::kProxyPort, "proxy port");
+  if (proxy_override > 0) {
+    ports_.proxy = proxy_override;
+  }
+
+  int server_override = GetPortOverrideFromCommandLine(
+      command_line, sumo::kServerPort, "server port");
+  if (server_override > 0) {
+    ports_.server = server_override;
+  }
+
+  LOG(INFO) << "sumo: Final ports after CLI overrides - "
+            << ports_.DebugString();
+}
+
+void SumoServerManager::SavePortsToPrefs() {
+  if (!local_state_) {
+    LOG(WARNING)
+        << "sumo: SavePortsToPrefs - no prefs available, skipping save";
+    return;
+  }
+
+  // Sumo: a --remote-debugging-port is per launch; never persist it as the
+  // managed CDP port used by later plain launches.
+  if (RemoteDebuggingPort(base::CommandLine::ForCurrentProcess()) == 0) {
+    local_state_->SetInteger(sumo_server::kCDPServerPort, ports_.cdp);
+  }
+  local_state_->SetInteger(sumo_server::kProxyPort, ports_.proxy);
+  local_state_->SetInteger(sumo_server::kServerPort, ports_.server);
+
+  // DEPRECATED: keep mcp_port in sync with server port for backward compat
+  local_state_->SetInteger(sumo_server::kMCPServerPort, ports_.server);
+
+  LOG(INFO) << "sumo: Saving to prefs - " << ports_.DebugString();
+}
+
+int SumoServerManager::FindAvailableServerPort(
+    int starting_port,
+    const std::set<int>& excluded,
+    bool allow_reuse) {
+  if (port_finder_for_testing_) {
+    return port_finder_for_testing_.Run(starting_port, excluded, allow_reuse);
+  }
+
+  return server_utils::FindAvailablePort(starting_port, excluded, allow_reuse);
+}
+
+void SumoServerManager::Start() {
+  if (started_ || stopping_ || is_running_) {
+    LOG(INFO) << "sumo: " << GetManagedServerDescriptor().log_name
+              << " already running";
+    return;
+  }
+
+  // Phase 1: Determine and resolve ports.
+  // Resolve runs unconditionally (even with --disable-server) so that
+  // CLI overrides are validated and persisted correctly.
+  LoadPortsFromPrefs();
+  EnsureMcpKey();
+  SetupPrefObservers();
+  ApplyCommandLineOverrides();
+  ResolvePortsForStartup();
+  SavePortsToPrefs();
+
+  base::CommandLine* command_line = base::CommandLine::ForCurrentProcess();
+
+  // Phase 2: Bind CDP to the resolved port.
+  // Must happen AFTER resolution, otherwise FindAvailablePort detects our
+  // own CDP binding as "port in use" and reassigns to a different port,
+  // causing the sidecar to connect to a port where nothing listens.
+  // No debugging port at launch: the managed server is private to Sumo's
+  // agent server. A --remote-debugging-port typed by hand starts Chromium's
+  // usual server instead, and the sidecar uses it.
+  if (command_line->HasSwitch(::switches::kRemoteDebuggingPort)) {
+    LOG(INFO) << "sumo: Skipping managed CDP server; the sidecar uses "
+              << "--remote-debugging-port " << ports_.cdp;
+  } else if (command_line->HasSwitch(sumo::kDisableServer)) {
+    LOG(INFO) << "sumo: No CDP server: the managed server is disabled and "
+              << "no --remote-debugging-port was given";
+  } else {
+    StartCDPServer();
+  }
+
+  if (command_line->HasSwitch(sumo::kDisableServer)) {
+    LOG(INFO) << "sumo: Managed server disabled via command line";
+    return;
+  }
+
+  // Phase 3: Sidecar lifecycle - lock, recover orphans, launch.
+  if (!AcquireLock()) {
+    return;
+  }
+
+  RecoverFromOrphan();
+
+  LOG(INFO) << "sumo: Starting " << GetManagedServerDescriptor().log_name;
+
+  started_ = true;
+  StartProxy();
+  ServerInstallation bundled;
+  bundled.executable = GetSumoServerExecutablePath();
+  bundled.resources = GetSumoServerResourcesPath();
+  version_store_ = std::make_unique<ServerVersionStore>(
+      GetSumoExecutionDir(), std::move(bundled),
+      GetManagedServerDescriptor());
+  // The browser UI and proxy can start immediately. Only the sidecar launch
+  // waits for local discovery; network polling is not involved in this choice.
+  version_store_->Initialize(
+      base::BindOnce(&SumoServerManager::OnVersionsInitialized,
+                     weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::OnVersionsInitialized() {
+  if (!started_) {
+    return;
+  }
+  activation_retry_timer_.Start(
+      FROM_HERE, kActivationRetryInterval, this,
+      &SumoServerManager::MaybeActivateReadyVersion);
+  // Not gated on a healthy server: when no local binary can serve, a new
+  // download is the only way out, and waiting for health would deadlock.
+  StartUpdater();
+  // The first launch waits for the database key; a restart has it already.
+  os_crypt_async::OSCryptAsync* os_crypt =
+      g_browser_process ? g_browser_process->os_crypt_async() : nullptr;
+  if (!os_crypt) {
+    LaunchSumoProcess();
+    return;
+  }
+  os_crypt->GetInstance(base::BindOnce(&SumoServerManager::OnEncryptorReady,
+                                       weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::OnEncryptorReady(
+    scoped_refptr<os_crypt_async::Encryptor> encryptor) {
+  base::FilePath state;
+  {
+    base::ScopedAllowBlocking allow_blocking;
+    state = GetProductStateDirectory(GetProduct());
+  }
+  base::ThreadPool::PostTaskAndReplyWithResult(
+      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
+      base::BindOnce(
+          [](base::FilePath key_file,
+             scoped_refptr<os_crypt_async::Encryptor> encryptor) {
+            return sumo_server::LoadOrCreateDatabaseKey(key_file, *encryptor);
+          },
+          state.AppendASCII("db").AppendASCII(
+              sumo_server::kDatabaseKeyFileName),
+          std::move(encryptor)),
+      base::BindOnce(&SumoServerManager::OnDatabaseKey,
+                     weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::OnDatabaseKey(std::string key) {
+  if (!started_) {
+    return;
+  }
+  database_key_ = std::move(key);
+  if (database_key_.empty()) {
+    LOG(WARNING) << "sumo: no database key this launch; saved sign-ins and "
+                 << "provider keys read as missing";
+  }
+  LaunchSumoProcess();
+}
+
+void SumoServerManager::Stop() {
+  if (stopping_ || (!started_ && !is_running_ && !launch_in_progress_)) {
+    return;
+  }
+  started_ = false;
+  stopping_ = true;
+  weak_factory_.InvalidateWeakPtrs();
+  health_check_timer_.Stop();
+  process_check_timer_.Stop();
+  startup_health_retry_timer_.Stop();
+  startup_health_deadline_timer_.Stop();
+  activation_retry_timer_.Stop();
+  relaunch_timer_.Stop();
+  readiness_loader_.reset();
+  ClearRunningInstallation();
+
+  if (updater_) {
+    updater_->Stop();
+    updater_.reset();
+  }
+  updater_started_ = false;
+  version_io_pending_ = version_store_ != nullptr;
+  if (version_store_) {
+    version_store_->Shutdown(
+        base::BindOnce(&SumoServerManager::OnVersionStoreStopped,
+                       process_weak_factory_.GetWeakPtr()));
+  }
+  next_installation_.reset();
+  StopProxy();
+  CompleteUpdate(false);
+
+  // An in-flight launch still owns a child-creation task. Its reply will stop
+  // that child before releasing the profile lock, rather than orphaning it.
+  if (!launch_in_progress_) {
+    TerminateSumoProcess(
+        base::BindOnce(&SumoServerManager::FinishStop,
+                       process_weak_factory_.GetWeakPtr()));
+  }
+}
+
+void SumoServerManager::FinishStop() {
+  if (!stopping_ || launch_in_progress_ || termination_in_progress_ ||
+      version_io_pending_ || process_.IsValid()) {
+    return;
+  }
+  launched_installation_.reset();
+  is_restarting_ = false;
+  {
+    base::ScopedAllowBlocking allow_blocking;
+    state_store_->Delete();
+    if (lock_file_.IsValid()) {
+      lock_file_.Unlock();
+      lock_file_.Close();
+    }
+  }
+  stopping_ = false;
+  LOG(INFO) << "sumo: Managed server stopped; released profile lock";
+}
+
+void SumoServerManager::OnVersionStoreStopped() {
+  version_store_.reset();
+  version_io_pending_ = false;
+  FinishStop();
+}
+
+void SumoServerManager::ClearRunningInstallation() {
+  is_running_ = false;
+  running_installation_.reset();
+  if (local_state_) {
+    local_state_->SetString(sumo_server::kServerVersion, std::string());
+  }
+}
+
+bool SumoServerManager::IsRunning() const {
+  return is_running_ && process_.IsValid();
+}
+
+void SumoServerManager::Shutdown() {
+  Stop();
+}
+
+void SumoServerManager::StartCDPServer() {
+  LOG(INFO) << "sumo: Starting the private CDP server on port " << ports_.cdp;
+
+  // It answers only a WebSocket on a secret browser path, made for this
+  // launch and given to the agent server alone (SUMO_CDP_PATH).
+  content::DevToolsAgentHost::StartSumoPrivateDebuggingServer(
+      std::make_unique<CDPServerSocketFactory>(ports_.cdp),
+      sumo_keys::PrivateCdpPath());
+  private_cdp_ = true;
+
+  // Note: StartRemoteDebuggingServer binds on the IO thread asynchronously.
+  // A synchronous port check here would race with the IO-thread bind and
+  // produce false failures. The port was validated as available by
+  // ResolvePortsForStartup() immediately before this call.
+  LOG(INFO) << "sumo: Private CDP server requested on 127.0.0.1:"
+            << ports_.cdp;
+}
+
+void SumoServerManager::StopCDPServer() {
+  if (ports_.cdp == 0) {
+    return;
+  }
+
+  LOG(INFO) << "sumo: Stopping CDP server";
+  content::DevToolsAgentHost::StopRemoteDebuggingServer();
+  ports_.cdp = 0;
+  private_cdp_ = false;
+}
+
+void SumoServerManager::StartProxy() {
+  server_proxy_ = std::make_unique<SumoServerProxy>();
+
+  content::GetIOThreadTaskRunner({})->PostTask(
+      FROM_HERE, base::BindOnce(
+                     [](SumoServerProxy* proxy, int port, std::string mcp_key,
+                        std::string launch_key, std::string mcp_port_key) {
+                       proxy->SetMcpKey(std::move(mcp_key));
+                       proxy->SetAgentServerKeys(std::move(launch_key),
+                                                 std::move(mcp_port_key));
+                       if (!proxy->Start(port)) {
+                         LOG(ERROR)
+                             << "sumo: Failed to start MCP proxy on port "
+                             << port;
+                       }
+                     },
+                     server_proxy_.get(), ports_.proxy, mcp_key_,
+                     sumo_keys::LaunchKey(), sumo_keys::McpPortKey()));
+}
+
+void SumoServerManager::StopProxy() {
+  if (server_proxy_) {
+    content::GetIOThreadTaskRunner({})->PostTask(
+        FROM_HERE, base::BindOnce(
+                       [](std::unique_ptr<SumoServerProxy> proxy) {
+                         proxy->Stop();
+                         // proxy destroyed on IO thread
+                       },
+                       std::move(server_proxy_)));
+  }
+}
+
+ServerLaunchConfig SumoServerManager::BuildLaunchConfig() {
+  ServerLaunchConfig config;
+  const ManagedServerDescriptor& descriptor = GetManagedServerDescriptor();
+
+  config.log_name = std::string(descriptor.log_name);
+  config.config_file_name =
+      base::FilePath::StringType(descriptor.config_file_name);
+  config.health_path = std::string(descriptor.health_path);
+  config.enable_updater = descriptor.enable_updater;
+
+  config.paths.fallback_exe = GetSumoServerExecutablePath();
+  config.paths.fallback_resources = GetSumoServerResourcesPath();
+  config.paths.execution = GetSumoExecutionDir();
+  {
+    base::ScopedAllowBlocking allow_blocking;
+    config.paths.state = GetProductStateDirectory(GetProduct());
+  }
+
+  // Capture one installation for this process. Never resolve executable and
+  // resources independently or relabel this process when ready state changes.
+  if (version_store_ && version_store_->initialized()) {
+    launched_installation_ = next_installation_.has_value()
+                                 ? *next_installation_
+                                 : version_store_->GetBestAvailable();
+    next_installation_.reset();
+    config.paths.exe = launched_installation_->executable;
+    config.paths.code = launched_installation_->code;
+    config.paths.resources = launched_installation_->resources;
+  } else {
+    config.paths.exe = config.paths.fallback_exe;
+    config.paths.resources = config.paths.fallback_resources;
+  }
+
+  config.ports = ports_;
+
+  config.identity.sumo_version =
+      std::string(version_info::GetSumoVersionNumber());
+  config.identity.chromium_version =
+      std::string(version_info::GetVersionNumber());
+
+  // The agent server's keys, in its environment only (never config.json):
+  // the launch key every request to it carries, the MCP port's key it gives
+  // coding agents, and the private CDP path.
+  config.environment["SUMO_LAUNCH_KEY"] = sumo_keys::LaunchKey();
+  config.environment["SUMO_MCP_KEY"] = mcp_key_;
+  config.environment["SUMO_AGENT_EXTENSION_ID"] = kAgentExtensionId;
+  config.environment["SUMO_MCP_PORT_KEY"] = sumo_keys::McpPortKey();
+  if (!database_key_.empty()) {
+    config.environment[sumo_server::kDatabaseKeyEnv] = database_key_;
+  }
+  if (private_cdp_) {
+    config.environment["SUMO_CDP_PATH"] = sumo_keys::PrivateCdpPath();
+  }
+
+  return config;
+}
+
+void SumoServerManager::LaunchSumoProcess() {
+  if (!started_ || launch_in_progress_ || termination_in_progress_) {
+    return;
+  }
+  // Health earned by a previous process must not forgive this one's strikes.
+  healthy_since_ = base::TimeTicks();
+  ServerLaunchConfig config = BuildLaunchConfig();
+  if (config.paths.execution.empty()) {
+    LOG(ERROR) << "sumo: Failed to resolve execution directory";
+    OnStrike("launch_failed");
+    return;
+  }
+
+  LOG(INFO) << "sumo: Launching " << config.log_name << " - "
+            << config.DebugString();
+  if (launched_installation_ && launched_installation_->version.IsValid()) {
+    LOG(INFO) << "sumo: Selected "
+              << (launched_installation_->downloaded ? "downloaded" : "bundled")
+              << " server " << launched_installation_->version.GetString();
+  }
+  launch_in_progress_ = true;
+  ++process_generation_;
+  health_check_in_progress_ = false;
+  ClearRunningInstallation();
+  auto controller = process_controller_;
+  base::ThreadPool::PostTaskAndReplyWithResult(
+      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
+      base::BindOnce(
+          [](std::shared_ptr<ProcessController> controller,
+             ServerLaunchConfig config) {
+            auto pending = std::make_unique<PendingServerLaunch>();
+            pending->result = controller->Launch(config);
+            return pending;
+          },
+          controller, config),
+      base::BindOnce(
+          [](base::WeakPtr<SumoServerManager> manager,
+             std::unique_ptr<PendingServerLaunch> pending) {
+            if (manager) {
+              manager->OnProcessLaunched(std::move(pending->result));
+            }
+          },
+          process_weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::OnProcessLaunched(LaunchResult result) {
+  launch_in_progress_ = false;
+  process_ = std::move(result.process);
+  if (!started_) {
+    TerminateSumoProcess(
+        base::BindOnce(&SumoServerManager::FinishStop,
+                       process_weak_factory_.GetWeakPtr()));
+    return;
+  }
+
+  if (result.used_fallback && version_store_ && launched_installation_) {
+    // The selected download's files vanished, so it can never run. Unlike
+    // a supervision rejection there is nothing worth keeping on disk.
+    version_store_->RemoveInvalidDownload(*launched_installation_);
+    launched_installation_ = version_store_->GetBundled();
+    CompleteUpdate(false);
+  }
+
+  if (!process_.IsValid()) {
+    LOG(ERROR) << "sumo: Failed to launch "
+               << GetManagedServerDescriptor().log_name;
+    OnStrike("launch_failed");
+    return;
+  }
+
+  is_running_ = true;
+  consecutive_health_failures_ = 0;
+  LOG(INFO) << "sumo: " << GetManagedServerDescriptor().log_name
+            << " started with PID: " << process_.Pid();
+
+  if (server_proxy_) {
+    content::GetIOThreadTaskRunner({})->PostTask(
+        FROM_HERE,
+        base::BindOnce(&SumoServerProxy::SetBackendPort,
+                       base::Unretained(server_proxy_.get()), ports_.server));
+  }
+
+  {
+    base::ScopedAllowBlocking allow_blocking;
+    std::optional<int64_t> creation_time =
+        server_utils::GetProcessCreationTime(process_.Pid());
+    if (creation_time) {
+      server_utils::ServerState state;
+      state.pid = process_.Pid();
+      state.creation_time = *creation_time;
+      if (!state_store_->Write(state)) {
+        LOG(WARNING) << "sumo: Failed to write server state file";
+      }
+    }
+  }
+
+  health_check_timer_.Start(FROM_HERE, kHealthCheckInterval, this,
+                            &SumoServerManager::CheckServerHealth);
+  process_check_timer_.Start(FROM_HERE, kProcessCheckInterval, this,
+                             &SumoServerManager::CheckProcessStatus);
+  // A launched PID is not yet an activated server. Bound startup separately
+  // from normal health monitoring, and only complete an OTA after HTTP health.
+  startup_health_deadline_timer_.Start(
+      FROM_HERE, kStartupGracePeriod,
+      base::BindOnce(&SumoServerManager::OnStartupHealthTimeout,
+                     weak_factory_.GetWeakPtr(), process_generation_));
+  CheckServerHealth();
+}
+
+void SumoServerManager::StartUpdater() {
+  if (updater_started_ || !started_) {
+    return;
+  }
+  const ManagedServerDescriptor& descriptor = GetManagedServerDescriptor();
+  if (!updater_) {
+    if (base::CommandLine::ForCurrentProcess()->HasSwitch(
+            sumo::kDisableServerUpdater) ||
+        !descriptor.enable_updater) {
+      return;
+    }
+    updater_ = std::make_unique<sumo_server::SumoServerUpdater>(this);
+  }
+  updater_started_ = true;
+  updater_->Start();
+}
+
+void SumoServerManager::CompleteUpdate(bool success) {
+  is_updating_ = false;
+  if (update_complete_callback_) {
+    std::move(update_complete_callback_).Run(success);
+  }
+}
+
+void SumoServerManager::TerminateSumoProcess(
+    base::OnceCallback<void()> callback) {
+  // Stop supersedes a queued restart but shares the same termination. Never
+  // launch a replacement or release the profile lock while that kill is
+  // pending.
+  termination_callback_ = std::move(callback);
+  if (termination_in_progress_) {
+    return;
+  }
+  readiness_loader_.reset();
+  health_check_timer_.Stop();
+  process_check_timer_.Stop();
+  startup_health_retry_timer_.Stop();
+  startup_health_deadline_timer_.Stop();
+  health_check_in_progress_ = false;
+  ++process_generation_;
+  ClearRunningInstallation();
+  if (!process_.IsValid()) {
+    std::move(termination_callback_).Run();
+    return;
+  }
+
+  termination_in_progress_ = true;
+  base::ThreadPool::PostTaskAndReplyWithResult(
+      FROM_HERE,
+      {base::MayBlock(), base::WithBaseSyncPrimitives(),
+       base::TaskPriority::USER_BLOCKING,
+       base::TaskShutdownBehavior::BLOCK_SHUTDOWN},
+      base::BindOnce(
+          [](std::shared_ptr<ProcessController> controller,
+             base::Process process, [[maybe_unused]] int server_port) {
+            int exit_code = 0;
+#if BUILDFLAG(IS_WIN)
+            // Sumo: let the server stop by itself first, so it can release a
+            // local model kept "Always loaded"; end it if it has not.
+            if (server_utils::RequestShutdown(server_port) &&
+                controller->WaitForExitWithTimeout(&process, base::Seconds(5),
+                                                   &exit_code)) {
+              return true;
+            }
+#endif
+#if BUILDFLAG(IS_POSIX)
+            if (kill(process.Pid(), SIGTERM) != 0) {
+              return errno == ESRCH;
+            }
+            // Unlike orphan recovery, this is our child. waitpid must reap it:
+            // kill(pid, 0) alone treats an exited zombie as a live server.
+            if (controller->WaitForExitWithTimeout(&process, base::Seconds(5),
+                                                   &exit_code)) {
+              return true;
+            }
+#endif
+            controller->Terminate(&process, false);
+            return controller->WaitForExitWithTimeout(
+                &process, base::Seconds(5), &exit_code);
+          },
+          process_controller_, process_.Duplicate(), ports_.server),
+      base::BindOnce(&SumoServerManager::OnTerminateProcessComplete,
+                     process_weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::OnTerminateProcessComplete(bool killed) {
+  termination_in_progress_ = false;
+  if (!killed) {
+    LOG(ERROR) << "sumo: Managed server termination failed; "
+                  "refusing to launch a second server";
+    termination_callback_.Reset();
+    is_restarting_ = false;
+    CompleteUpdate(false);
+    return;
+  }
+  process_.Close();
+  if (termination_callback_) {
+    std::move(termination_callback_).Run();
+  }
+}
+
+void SumoServerManager::OnProcessExited(int exit_code) {
+  if (!started_ || termination_in_progress_) {
+    return;
+  }
+  LOG(INFO) << "sumo: Managed server exited with code " << exit_code;
+  const bool was_starting = !running_installation_.has_value();
+  health_check_timer_.Stop();
+  process_check_timer_.Stop();
+  startup_health_retry_timer_.Stop();
+  startup_health_deadline_timer_.Stop();
+  readiness_loader_.reset();
+  health_check_in_progress_ = false;
+  ++process_generation_;
+  process_.Close();
+  ClearRunningInstallation();
+
+  // Our own terminations never reach here (termination_in_progress_), so any
+  // exit is a failure, including a clean exit after someone else's SIGTERM.
+  if (exit_code == kExitCodePortConflict) {
+    advance_port_on_restart_ = true;
+  }
+  OnStrike(was_starting ? "startup_exit" : "crash");
+}
+
+void SumoServerManager::CheckServerHealth() {
+  if (!is_running_ || health_check_in_progress_ || termination_in_progress_) {
+    return;
+  }
+  health_check_in_progress_ = true;
+  const uint64_t generation = process_generation_;
+  health_checker_->CheckHealth(
+      ports_.server, std::string(GetManagedServerDescriptor().health_path),
+      base::BindOnce(
+          [](base::WeakPtr<SumoServerManager> manager, uint64_t generation,
+             bool success) {
+            // A late response from the old port/process must not mark its
+            // replacement healthy or complete the replacement's activation.
+            if (manager && generation == manager->process_generation_) {
+              manager->health_check_in_progress_ = false;
+              manager->OnHealthCheckComplete(success);
+            }
+          },
+          weak_factory_.GetWeakPtr(), generation));
+}
+
+void SumoServerManager::CheckProcessStatus() {
+  if (!is_running_ || !process_.IsValid() || termination_in_progress_) {
+    return;
+  }
+
+  int exit_code = 0;
+  bool exited = process_.WaitForExitWithTimeout(base::TimeDelta(), &exit_code);
+  VLOG(1) << "sumo: CheckProcessStatus PID: " << process_.Pid()
+          << ", WaitForExitWithTimeout returned: " << exited
+          << ", exit_code: " << exit_code;
+
+  if (exited) {
+    OnProcessExited(exit_code);
+  }
+}
+
+void SumoServerManager::OnHealthCheckComplete(bool success) {
+  if (!is_running_ || termination_in_progress_) {
+    return;
+  }
+  if (success) {
+    consecutive_health_failures_ = 0;
+    if (healthy_since_.is_null()) {
+      healthy_since_ = base::TimeTicks::Now();
+    } else if (base::TimeTicks::Now() - healthy_since_ >= kStableWindow) {
+      ForgiveStrikes();
+    }
+    if (!running_installation_ && launched_installation_) {
+      running_installation_ = launched_installation_;
+      startup_health_retry_timer_.Stop();
+      startup_health_deadline_timer_.Stop();
+      is_restarting_ = false;
+      if (local_state_) {
+        const base::Version version = GetRunningVersion();
+        local_state_->SetString(sumo_server::kServerVersion,
+                                version.IsValid() ? version.GetString() : "");
+        local_state_->SetBoolean(sumo_server::kRestartServerRequested,
+                                 false);
+      }
+      LOG(INFO) << "sumo: Confirmed healthy server "
+                << (GetRunningVersion().IsValid()
+                        ? GetRunningVersion().GetString()
+                        : "(unknown version)");
+      CompleteUpdate(true);
+      if (version_store_ && running_installation_) {
+        version_store_->RemoveSuperseded(*running_installation_);
+      }
+      MaybeActivateReadyVersion();
+    }
+    return;
+  }
+
+  if (!running_installation_ && launched_installation_) {
+    // An independent deadline also covers hung HTTP requests; this short retry
+    // allows normal server startup latency without publishing an active
+    // version.
+    startup_health_retry_timer_.Start(
+        FROM_HERE, kStartupHealthRetryInterval, this,
+        &SumoServerManager::CheckServerHealth);
+    return;
+  }
+
+  healthy_since_ = base::TimeTicks();
+  if (++consecutive_health_failures_ >= kMaxConsecutiveHealthCheckFailures) {
+    consecutive_health_failures_ = 0;
+    OnStrike("health_check");
+  }
+}
+
+void SumoServerManager::OnStartupHealthTimeout(uint64_t generation) {
+  if (!started_ || generation != process_generation_ || running_installation_) {
+    return;
+  }
+  LOG(ERROR)
+      << "sumo: Server did not become healthy before startup deadline";
+  OnStrike("startup_deadline");
+}
+
+void SumoServerManager::OnStrike(std::string_view reason) {
+  if (!started_ || !version_store_) {
+    return;
+  }
+  ++strikes_;
+  LOG(WARNING) << "sumo: Strike " << strikes_ << "/" << kMaxStrikes
+               << " (" << reason << ") against "
+               << (launched_installation_ ? Describe(*launched_installation_)
+                                          : "unknown")
+               << " server";
+
+  base::TimeDelta delay;
+  if (strikes_ >= kMaxStrikes) {
+    strikes_ = 0;
+    SwitchAwayFromLaunchedInstallation(reason);
+    const int installations = version_store_->fallback_download() ? 2 : 1;
+    if (++failed_installations_ >= installations) {
+      LOG(ERROR) << "sumo: Every server installation failed; retrying in "
+                 << kFailedCycleDelay.InSeconds() << "s";
+      failed_installations_ = 0;
+      delay = kFailedCycleDelay;
+    }
+  }
+  RelaunchAfterFailure(delay);
+}
+
+void SumoServerManager::InvalidateDownloadedServer() {
+  if (!started_ || !version_store_ || !launched_installation_ ||
+      !launched_installation_->downloaded) {
+    return;
+  }
+  strikes_ = 0;
+  SwitchAwayFromLaunchedInstallation("invalidated");
+  RelaunchAfterFailure(base::TimeDelta());
+}
+
+void SumoServerManager::SwitchAwayFromLaunchedInstallation(
+    std::string_view reason) {
+  if (!launched_installation_) {
+    return;
+  }
+  // The relaunch asks GetBestAvailable(), so switching only updates rejection.
+  const ServerInstallation failed = *launched_installation_;
+  base::DictValue properties;
+  properties.Set("version", VersionString(failed.version));
+  properties.Set("reason", reason);
+
+  if (failed.downloaded) {
+    LOG(WARNING) << "sumo: Rejecting " << Describe(failed)
+                 << " server for this session; falling back to bundled";
+    version_store_->set_rejected_version(failed.version);
+    properties.Set("bundled_version",
+                   VersionString(version_store_->GetBundled().version));
+    LogSupervisionEvent("server.ota.rejected", failed.version,
+                        std::move(properties));
+    return;
+  }
+
+  // The bundled server cannot serve either. A newer download that fails
+  // sometimes beats an old binary that never starts, and it is the only way
+  // back when that download already migrated user data past the bundle.
+  // Readmitting also lets the updater re-fetch it if its files are gone.
+  LOG(ERROR) << "sumo: Bundled server out of strikes; readmitting the "
+                "downloaded server";
+  version_store_->set_rejected_version(base::Version());
+  const std::optional<ServerInstallation>& download =
+      version_store_->fallback_download();
+  properties.Set("download_version",
+                 download ? VersionString(download->version) : "none");
+  LogSupervisionEvent("server.bundled.failed", failed.version,
+                      std::move(properties));
+}
+
+void SumoServerManager::ForgiveStrikes() {
+  strikes_ = 0;
+  failed_installations_ = 0;
+}
+
+void SumoServerManager::RelaunchAfterFailure(base::TimeDelta delay) {
+  // An activation that ends in a strike did not succeed.
+  CompleteUpdate(false);
+  next_installation_.reset();
+  is_restarting_ = true;
+  TerminateSumoProcess(
+      base::BindOnce(&SumoServerManager::ScheduleRelaunch,
+                     weak_factory_.GetWeakPtr(), delay));
+}
+
+void SumoServerManager::ScheduleRelaunch(base::TimeDelta delay) {
+  if (!started_) {
+    return;
+  }
+  LOG(INFO) << "sumo: Relaunching "
+            << GetManagedServerDescriptor().log_name << " in "
+            << delay.InSeconds() << "s";
+  relaunch_timer_.Start(
+      FROM_HERE, delay,
+      base::BindOnce(&SumoServerManager::ContinueRestartAfterTerminate,
+                     weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::LogSupervisionEvent(std::string_view event,
+                                                 const base::Version& version,
+                                                 base::DictValue properties) {
+  // Written to the local log only (Sumo has no analytics). A stuck install
+  // repeats the same failure every few minutes, so each is logged once.
+  if (!reported_supervision_events_
+           .insert(base::StrCat({event, ":", VersionString(version)}))
+           .second) {
+    return;
+  }
+  LOG(WARNING) << "sumo: " << event << " " << properties.DebugString();
+}
+
+void SumoServerManager::RestartSumoProcess() {
+  LOG(INFO) << "sumo: Restarting "
+            << GetManagedServerDescriptor().log_name;
+
+  if (!started_ || !version_store_ || !version_store_->initialized() ||
+      launch_in_progress_ || is_restarting_ || is_updating_) {
+    LOG(INFO) << "sumo: Restart already in progress or not initialized";
+    return;
+  }
+  is_restarting_ = true;
+
+  health_check_timer_.Stop();
+  process_check_timer_.Stop();
+
+  TerminateSumoProcess(
+      base::BindOnce(&SumoServerManager::ContinueRestartAfterTerminate,
+                     weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::ContinueRestartAfterTerminate() {
+  base::CommandLine* cl = base::CommandLine::ForCurrentProcess();
+  std::set<int> assigned;
+  assigned.insert(ports_.cdp);
+  assigned.insert(ports_.proxy);
+
+  const int previous_server_port = ports_.server;
+  if (!cl->HasSwitch(sumo::kServerPort)) {
+    const bool advance_port = advance_port_on_restart_;
+    const int starting_port =
+        advance_port ? previous_server_port + 1 : previous_server_port;
+    ports_.server = FindAvailableServerPort(starting_port, assigned,
+                                            /*allow_reuse=*/!advance_port);
+  }
+  advance_port_on_restart_ = false;
+  assigned.insert(ports_.server);
+
+  if (ports_.server == previous_server_port) {
+    LOG(INFO) << "sumo: Restart keeping server port - "
+              << ports_.DebugString();
+  } else {
+    LOG(INFO) << "sumo: Restart moved server port from "
+              << previous_server_port << " to " << ports_.server << " - "
+              << ports_.DebugString();
+  }
+
+  SavePortsToPrefs();
+  LaunchSumoProcess();
+}
+
+void SumoServerManager::RestartServerForUpdate(
+    UpdateCompleteCallback callback) {
+  LOG(INFO) << "sumo: Restarting server for OTA update";
+
+  if (!started_ || launch_in_progress_ || termination_in_progress_ ||
+      is_restarting_ || is_updating_) {
+    LOG(WARNING) << "sumo: Restart already in progress, deferring update";
+    std::move(callback).Run(false);
+    return;
+  }
+
+  is_updating_ = true;
+  update_complete_callback_ = std::move(callback);
+
+  is_restarting_ = true;
+  health_check_timer_.Stop();
+  process_check_timer_.Stop();
+
+  TerminateSumoProcess(
+      base::BindOnce(&SumoServerManager::ContinueUpdateAfterTerminate,
+                     weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::ContinueUpdateAfterTerminate() {
+  ContinueRestartAfterTerminate();
+}
+
+ServerVersionStore& SumoServerManager::GetVersionStore() {
+  CHECK(version_store_);
+  return *version_store_;
+}
+
+base::Version SumoServerManager::GetRunningVersion() const {
+  return running_installation_ ? running_installation_->version
+                               : base::Version();
+}
+
+void SumoServerManager::MaybeActivateReadyVersion() {
+  if (!started_ || is_updating_ || launch_in_progress_ ||
+      termination_in_progress_ || readiness_loader_ || !version_store_ ||
+      !version_store_->initialized()) {
+    return;
+  }
+  const ServerInstallation target = version_store_->GetBestAvailable();
+  if (!target.downloaded) {
+    return;
+  }
+  if (!running_installation_ || !is_running_) {
+    ActivateWithoutHealthyServer(target);
+    return;
+  }
+  const base::Version running = GetRunningVersion();
+  if (is_restarting_ || (running.IsValid() && target.version <= running)) {
+    return;
+  }
+
+  const std::string readiness_path(
+      GetManagedServerDescriptor().updater.readiness_path);
+  if (readiness_path.empty()) {
+    ActivateInstallation(target);
+    return;
+  }
+
+  auto request = std::make_unique<network::ResourceRequest>();
+  request->url =
+      GURL("http://127.0.0.1:" + base::NumberToString(ports_.server) +
+           readiness_path);
+  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
+  request->headers.SetHeader(sumo_keys::kLaunchKeyHeader,
+                             sumo_keys::LaunchKey());
+  readiness_loader_ = network::SimpleURLLoader::Create(
+      std::move(request), GetStatusTrafficAnnotation());
+  readiness_loader_->SetTimeoutDuration(sumo_server::kStatusCheckTimeout);
+  readiness_loader_->DownloadToString(
+      g_browser_process->system_network_context_manager()
+          ->GetURLLoaderFactory(),
+      base::BindOnce(&SumoServerManager::OnReadinessChecked,
+                     weak_factory_.GetWeakPtr(), target, process_generation_),
+      4096);
+}
+
+void SumoServerManager::OnReadinessChecked(
+    ServerInstallation installation,
+    uint64_t generation,
+    std::optional<std::string> response) {
+  readiness_loader_.reset();
+  if (!started_ || generation != process_generation_ || !version_store_ ||
+      !running_installation_) {
+    return;
+  }
+  // Unavailable/malformed readiness is not consent to interrupt work. Keep the
+  // ready installation and let the independent activation timer try again.
+  const std::optional<base::Value> status =
+      response ? base::JSONReader::Read(*response, base::JSON_PARSE_RFC)
+               : std::nullopt;
+  if (!status || !status->is_dict() ||
+      !status->GetDict().FindBool("can_update").value_or(false)) {
+    LOG(INFO) << "sumo: Server busy or readiness unknown; keeping version "
+              << installation.version.GetString() << " ready for retry";
+    return;
+  }
+  const base::Version best = version_store_->GetBestAvailable().version;
+  if (!best.IsValid() || best != installation.version) {
+    MaybeActivateReadyVersion();
+    return;
+  }
+  ActivateInstallation(installation);
+}
+
+void SumoServerManager::ActivateWithoutHealthyServer(
+    const ServerInstallation& target) {
+  // Already starting this version or a newer one. A pending relaunch picks the
+  // best version when it fires; preempting it would cut the failed-cycle pause.
+  if (!launched_installation_ || relaunch_timer_.IsRunning() ||
+      (launched_installation_->version.IsValid() &&
+       target.version <= launched_installation_->version)) {
+    return;
+  }
+  // No healthy server means no in-flight work to interrupt and nobody to ask
+  // for can_update. Waiting for health here is what kept a boot-looping bundle
+  // from ever switching to a fixed download.
+  LOG(INFO) << "sumo: No healthy server; activating ready version "
+            << target.version.GetString() << " now";
+  ForgiveStrikes();
+  next_installation_.reset();
+  is_restarting_ = true;
+  TerminateSumoProcess(
+      base::BindOnce(&SumoServerManager::ContinueRestartAfterTerminate,
+                     weak_factory_.GetWeakPtr()));
+}
+
+void SumoServerManager::ActivateInstallation(
+    const ServerInstallation& installation) {
+  if (!started_ || is_restarting_ || is_updating_ || launch_in_progress_ ||
+      termination_in_progress_) {
+    return;
+  }
+  ForgiveStrikes();
+  next_installation_ = installation;
+  const base::Version old_version = GetRunningVersion();
+  RestartServerForUpdate(base::BindOnce(
+      &SumoServerManager::OnReadyVersionActivated,
+      weak_factory_.GetWeakPtr(), old_version, installation.version));
+}
+
+void SumoServerManager::OnReadyVersionActivated(
+    const base::Version& old_version,
+    const base::Version& new_version,
+    bool success) {
+  base::DictValue properties;
+  properties.Set("old_version",
+                 old_version.IsValid() ? old_version.GetString() : "unknown");
+  properties.Set("new_version", new_version.GetString());
+  if (!success) {
+    properties.Set("stage", "activation");
+    properties.Set("error", "Prepared server failed to become healthy");
+  }
+  LOG(INFO) << "sumo: " << (success ? "server.ota.success" : "server.ota.error")
+            << " " << properties.DebugString();
+}
+
+void SumoServerManager::EnsureMcpKey() {
+  std::string key =
+      local_state_ ? local_state_->GetString(sumo_server::kMCPKey) : "";
+  if (!sumo_keys::IsValidMcpKey(key)) {
+    // First run (or a damaged value): the MCP port gets its key now.
+    key = sumo_keys::MakeMcpKey();
+    if (local_state_) {
+      local_state_->SetString(sumo_server::kMCPKey, key);
+    }
+  }
+  mcp_key_ = key;
+}
+
+void SumoServerManager::OnMcpKeyChanged() {
+  if (!local_state_) {
+    return;
+  }
+
+  const std::string key = local_state_->GetString(sumo_server::kMCPKey);
+  if (!sumo_keys::IsValidMcpKey(key)) {
+    // Settings > MCP > New key clears the pref: make the new key, outside
+    // this pref notification.
+    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
+        FROM_HERE, base::BindOnce(&SumoServerManager::MakeNewMcpKey,
+                                  weak_factory_.GetWeakPtr()));
+    return;
+  }
+  if (key == mcp_key_) {
+    return;
+  }
+
+  // A new key ends the old one at once: the MCP port closes every connection
+  // and takes only the new key; the agent server restarts to get it.
+  LOG(INFO) << "sumo: The MCP key changed; the old key ends now";
+  mcp_key_ = key;
+  if (server_proxy_) {
+    content::GetIOThreadTaskRunner({})->PostTask(
+        FROM_HERE, base::BindOnce(&SumoServerProxy::SetMcpKey,
+                                  base::Unretained(server_proxy_.get()), key));
+  }
+  if (is_running_) {
+    RestartSumoProcess();
+  }
+}
+
+void SumoServerManager::MakeNewMcpKey() {
+  if (!local_state_ ||
+      sumo_keys::IsValidMcpKey(
+          local_state_->GetString(sumo_server::kMCPKey))) {
+    return;
+  }
+  local_state_->SetString(sumo_server::kMCPKey, sumo_keys::MakeMcpKey());
+}
+
+void SumoServerManager::OnProxyPortChanged() {
+  if (!is_running_ || !local_state_) {
+    return;
+  }
+  if (base::CommandLine::ForCurrentProcess()->HasSwitch(
+          sumo::kProxyPort)) {
+    LOG(INFO) << "sumo: Ignoring proxy_port pref change "
+              << "(CLI --sumo-proxy-port overrides)";
+    return;
+  }
+
+  int new_port = local_state_->GetInteger(sumo_server::kProxyPort);
+  if (new_port <= 0) {
+    new_port = sumo_server::kDefaultProxyPort;
+  }
+  if (new_port == ports_.proxy) {
+    return;
+  }
+  if (!net::IsPortValid(new_port)) {
+    LOG(WARNING) << "sumo: Invalid proxy port " << new_port
+                 << " (must be 1-65535), ignoring pref change";
+    return;
+  }
+  if (new_port == ports_.cdp || new_port == ports_.server) {
+    LOG(WARNING) << "sumo: Proxy port " << new_port
+                 << " collides with another bound port, ignoring pref change";
+    return;
+  }
+
+  LOG(INFO) << "sumo: proxy_port preference changed from " << ports_.proxy
+            << " to " << new_port << ", rebinding proxy and restarting server";
+  ports_.proxy = new_port;
+  SavePortsToPrefs();
+  StopProxy();
+  StartProxy();
+  RestartSumoProcess();
+}
+
+void SumoServerManager::OnRestartServerRequestedChanged() {
+  if (!local_state_) {
+    return;
+  }
+
+  bool restart_requested =
+      local_state_->GetBoolean(sumo_server::kRestartServerRequested);
+
+  if (!restart_requested) {
+    return;
+  }
+
+  LOG(INFO) << "sumo: Server restart requested via preference";
+  RestartSumoProcess();
+}
+
+base::FilePath SumoServerManager::GetSumoServerResourcesPath() const {
+  base::CommandLine* command_line = base::CommandLine::ForCurrentProcess();
+  if (command_line->HasSwitch(sumo::kServerResourcesDir)) {
+    base::FilePath custom_path =
+        command_line->GetSwitchValuePath(sumo::kServerResourcesDir);
+    LOG(INFO) << "sumo: Using custom resources dir from command line: "
+              << custom_path;
+    return custom_path;
+  }
+
+  base::FilePath exe_dir;
+
+#if BUILDFLAG(IS_MAC)
+  if (!base::PathService::Get(base::DIR_EXE, &exe_dir)) {
+    LOG(ERROR) << "sumo: Failed to get executable directory";
+    return base::FilePath();
+  }
+  exe_dir = exe_dir.DirName().Append("Resources");
+
+#elif BUILDFLAG(IS_WIN)
+  if (!base::PathService::Get(base::DIR_EXE, &exe_dir)) {
+    LOG(ERROR) << "sumo: Failed to get executable directory";
+    return base::FilePath();
+  }
+  exe_dir = exe_dir.AppendASCII(version_info::GetVersionNumber());
+
+#elif BUILDFLAG(IS_LINUX)
+  if (!base::PathService::Get(base::DIR_EXE, &exe_dir)) {
+    LOG(ERROR) << "sumo: Failed to get executable directory";
+    return base::FilePath();
+  }
+#endif
+
+  return exe_dir.Append(GetManagedServerDescriptor().bundle_dir)
+      .Append(FILE_PATH_LITERAL("default"))
+      .Append(FILE_PATH_LITERAL("resources"));
+}
+
+base::FilePath SumoServerManager::GetSumoExecutionDir() const {
+  base::FilePath user_data_dir;
+  if (!base::PathService::Get(chrome::DIR_USER_DATA, &user_data_dir)) {
+    LOG(ERROR) << "sumo: Failed to resolve DIR_USER_DATA path";
+    return base::FilePath();
+  }
+
+  base::FilePath exec_dir =
+      user_data_dir.Append(FILE_PATH_LITERAL(".sumo"));
+
+  base::ScopedAllowBlocking allow_blocking;
+  if (!base::PathExists(exec_dir)) {
+    if (!base::CreateDirectory(exec_dir)) {
+      LOG(ERROR) << "sumo: Failed to create execution directory: "
+                 << exec_dir;
+      return base::FilePath();
+    }
+  }
+
+  LOG(INFO) << "sumo: Using execution directory: " << exec_dir;
+  return exec_dir;
+}
+
+base::FilePath SumoServerManager::GetSumoServerExecutablePath()
+    const {
+  base::FilePath sumo_exe =
+      GetSumoServerResourcesPath()
+          .Append(FILE_PATH_LITERAL("bin"))
+          .Append(GetManagedServerDescriptor().binary_name);
+
+#if BUILDFLAG(IS_WIN)
+  sumo_exe = sumo_exe.AddExtension(FILE_PATH_LITERAL(".exe"));
+#endif
+
+  return sumo_exe;
+}
+
+}  // namespace sumo
