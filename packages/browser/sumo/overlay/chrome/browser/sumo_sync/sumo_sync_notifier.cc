// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_sync/sumo_sync_notifier.h"

#include <algorithm>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/strings/string_number_conversions.h"
#include "base/values.h"
#include "brave/components/sync/service/brave_sync_auth_manager.h"
#include "brave/components/sync/service/brave_sync_service_impl.h"
#include "chrome/browser/sumo_link/sumo_link_prefs.h"
#include "components/prefs/pref_service.h"
#include "components/sync/base/data_type.h"
#include "components/sync/service/sync_service_impl.h"
#include "components/sync_device_info/device_info.h"
#include "components/sync_device_info/device_info_sync_service.h"
#include "components/sync_device_info/local_device_info_provider.h"
#include "net/base/load_flags.h"
#include "net/base/url_util.h"
#include "net/http/http_request_headers.h"
#include "net/http/http_response_headers.h"
#include "net/http/http_status_code.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/gurl.h"

namespace sumo_sync {

namespace {

// sumo-link holds a poll up to 55 s; the loader gives up a little later.
constexpr int kWaitSeconds = 50;
constexpr base::TimeDelta kRequestTimeout = base::Seconds(kWaitSeconds + 15);
constexpr base::TimeDelta kMinBackoff = base::Seconds(5);
constexpr base::TimeDelta kMaxBackoff = base::Minutes(1);
constexpr size_t kMaxBodySize = 1024;

constexpr net::NetworkTrafficAnnotationTag kTrafficAnnotation =
    net::DefineNetworkTrafficAnnotation("sumo_sync_notify", R"(
    semantics {
      sender: "Sumo Sync"
      description:
        "Waits on this computer's SumoLink helper (sumo-link.exe) to hear "
        "when another device of the user's sync chain has saved a change, so "
        "this profile fetches it at once."
      trigger: "While Sumo Sync runs on a chain and SumoLink is on."
      data:
        "The chain's sync token and this device's sync id, sent only to "
        "localhost. Synced data itself never passes here."
      destination: LOCAL
    }
    policy {
      cookies_allowed: NO
      setting:
        "Settings > Advanced > SumoLink, and the Sync card in AI & Agents."
      policy_exception_justification: "Local helper only."
    })");

syncer::BraveSyncServiceImpl* AsBrave(syncer::SyncService* service) {
  return static_cast<syncer::BraveSyncServiceImpl*>(service);
}

}  // namespace

SumoSyncNotifier::SumoSyncNotifier(
    syncer::SyncService* sync_service,
    syncer::DeviceInfoSyncService* device_info_service,
    PrefService* local_state,
    scoped_refptr<network::SharedURLLoaderFactory> url_loader_factory)
    : sync_service_(sync_service),
      device_info_service_(device_info_service),
      local_state_(local_state),
      url_loader_factory_(std::move(url_loader_factory)),
      backoff_(kMinBackoff) {
  local_state_registrar_.Init(local_state_);
  local_state_registrar_.Add(
      sumo_link::kSyncPortPref,
      base::BindRepeating(&SumoSyncNotifier::OnSyncPortChanged,
                          base::Unretained(this)));
  sync_observation_.Observe(sync_service_);
  Update();
}

SumoSyncNotifier::~SumoSyncNotifier() = default;

void SumoSyncNotifier::Shutdown() {
  Stop();
  sync_observation_.Reset();
  local_state_registrar_.RemoveAll();
  sync_service_ = nullptr;
  device_info_service_ = nullptr;
}

void SumoSyncNotifier::OnStateChanged(syncer::SyncService* sync) {
  Update();
}

void SumoSyncNotifier::OnSyncShutdown(syncer::SyncService* sync) {
  Stop();
  sync_observation_.Reset();
  sync_service_ = nullptr;
}

void SumoSyncNotifier::OnSyncPortChanged() {
  Stop();
  if (sync_service_) {
    // The engine reads the address at start: restart it on the new port.
    static_cast<syncer::SyncServiceImpl*>(sync_service_.get())
        ->OnSumoSyncUrlChanged();
  }
  Update();
}

void SumoSyncNotifier::Update() {
  // Not only while ACTIVE: a profile sumo-link refuses (still on the old chain
  // after a reset) may never get there, and the poll's 403 is what moves it.
  const bool should_poll =
      sync_service_ &&
      sync_service_->GetTransportState() !=
          syncer::SyncService::TransportState::DISABLED &&
      sumo_link::GetSyncServiceURL(local_state_).is_valid() &&
      !AsBrave(sync_service_)->GetChainIdForSumo().empty();
  if (!should_poll) {
    Stop();
    return;
  }
  if (!polling_) {
    polling_ = true;
    backoff_ = kMinBackoff;
    seq_.reset();
    Poll();
  }
}

void SumoSyncNotifier::Poll() {
  if (!polling_ || loader_ || retry_timer_.IsRunning()) {
    return;
  }
  const GURL base = sumo_link::GetSyncServiceURL(local_state_);
  const std::string token = AsBrave(sync_service_)->GetAccessTokenForSumo();
  if (!base.is_valid() || token.empty()) {
    retry_timer_.Start(FROM_HERE, backoff_,
                       base::BindOnce(&SumoSyncNotifier::Poll,
                                      weak_factory_.GetWeakPtr()));
    return;
  }

  // <sync url>/notify?since=<seq>&guid=<cache guid>&wait=<s>; without since
  // the server answers at once with its current counter.
  GURL url(base.spec() + "/notify");
  if (seq_) {
    url = net::AppendQueryParameter(url, "since",
                                    base::NumberToString(*seq_));
  }
  const syncer::DeviceInfo* local_device =
      device_info_service_
          ? device_info_service_->GetLocalDeviceInfoProvider()
                ->GetLocalDeviceInfo()
          : nullptr;
  if (local_device) {
    url = net::AppendQueryParameter(url, "guid", local_device->guid());
  }
  url = net::AppendQueryParameter(url, "wait",
                                  base::NumberToString(kWaitSeconds));

  auto request = std::make_unique<network::ResourceRequest>();
  request->url = url;
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  request->headers.SetHeader(net::HttpRequestHeaders::kAuthorization,
                             "Bearer " + token);
  loader_ = network::SimpleURLLoader::Create(std::move(request),
                                             kTrafficAnnotation);
  loader_->SetTimeoutDuration(kRequestTimeout);
  loader_->SetAllowHttpErrorResults(true);
  loader_->DownloadToString(
      url_loader_factory_.get(),
      base::BindOnce(&SumoSyncNotifier::OnPollDone,
                     weak_factory_.GetWeakPtr()),
      kMaxBodySize);
}

void SumoSyncNotifier::OnPollDone(std::optional<std::string> body) {
  const int status =
      loader_->ResponseInfo() && loader_->ResponseInfo()->headers
          ? loader_->ResponseInfo()->headers->response_code()
          : 0;
  loader_.reset();
  if (!polling_ || !sync_service_) {
    return;
  }
  if (status == net::HTTP_FORBIDDEN) {
    FetchHandoff();
    return;
  }
  std::optional<base::DictValue> answer;
  if (body && status == net::HTTP_OK) {
    answer = base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC);
  }
  const std::optional<double> seq =
      answer ? answer->FindDouble("seq") : std::nullopt;
  if (!seq) {
    // sumo-link stopped, or the token expired (sync gets a new one at its
    // next request): try again later.
    RetryLater();
    return;
  }
  backoff_ = kMinBackoff;
  const bool first = !seq_.has_value();
  seq_ = static_cast<int64_t>(*seq);
  // The first answer after a (re)start fetches too: sumo-link may have been
  // off, and changes made meanwhile wait there.
  if (first || answer->FindBool("changed").value_or(false)) {
    sync_service_->TriggerRefresh(
        syncer::SyncService::TriggerRefreshSource::kSyncInvalidationsService,
        sync_service_->GetActiveDataTypes());
  }
  Poll();
}

void SumoSyncNotifier::RetryLater() {
  retry_timer_.Start(
      FROM_HERE, backoff_,
      base::BindOnce(&SumoSyncNotifier::Poll, weak_factory_.GetWeakPtr()));
  backoff_ = std::min(backoff_ * 2, kMaxBackoff);
}

void SumoSyncNotifier::FetchHandoff() {
  const int port = local_state_->GetInteger(sumo_link::kControlPortPref);
  const std::string token =
      local_state_->GetString(sumo_link::kControlTokenPref);
  if (port <= 0 || token.empty()) {
    RetryLater();
    return;
  }
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = GURL("http://127.0.0.1:" + base::NumberToString(port) +
                      "/control/sync-handoff");
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  request->headers.SetHeader(net::HttpRequestHeaders::kAuthorization,
                             "Bearer " + token);
  handoff_loader_ = network::SimpleURLLoader::Create(std::move(request),
                                                     kTrafficAnnotation);
  handoff_loader_->SetTimeoutDuration(base::Seconds(10));
  handoff_loader_->DownloadToString(
      url_loader_factory_.get(),
      base::BindOnce(&SumoSyncNotifier::OnHandoff,
                     weak_factory_.GetWeakPtr()),
      kMaxBodySize);
}

void SumoSyncNotifier::OnHandoff(std::optional<std::string> body) {
  handoff_loader_.reset();
  if (!polling_ || !sync_service_) {
    return;
  }
  std::optional<base::DictValue> answer;
  if (body) {
    answer = base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC);
  }
  const std::string* chain_id = answer ? answer->FindString("chain_id") : nullptr;
  const std::string* seed = answer ? answer->FindString("seed") : nullptr;
  const std::string* leave = answer ? answer->FindString("leave") : nullptr;
  const std::string mine = AsBrave(sync_service_)->GetChainIdForSumo();
  // Only a seed that matches the chain sumo-link now serves, and only if this
  // profile is not on it already. Otherwise another profile started its own
  // chain: the Sync card shows that, nothing moves here.
  if (!chain_id || !seed || seed->empty() || mine == *chain_id ||
      syncer::BraveSyncAuthManager::ChainIdForSeedForSumo(*seed) !=
          *chain_id) {
    if (leave && !leave->empty() && *leave == mine) {
      // Another computer's chain, whose sync ended here, and no chain of this
      // computer to go back to: sync goes off. Local data stays, and nothing
      // is sent to that chain.
      Stop();
      AsBrave(sync_service_)->OnSelfDeviceInfoDeleted(base::DoNothing());
      return;
    }
    RetryLater();
    return;
  }
  Stop();
  if (!AsBrave(sync_service_)->MoveToChainForSumo(*seed)) {
    LOG(WARNING) << "Sumo Sync: could not move to the handed-over chain";
  }
  // Update() starts the poll again once sync is active on the new chain.
}

void SumoSyncNotifier::Stop() {
  polling_ = false;
  loader_.reset();
  handoff_loader_.reset();
  retry_timer_.Stop();
}

}  // namespace sumo_sync
