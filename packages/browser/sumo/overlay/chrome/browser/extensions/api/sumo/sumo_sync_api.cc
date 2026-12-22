// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// chrome.sumo's Sumo Sync functions: the Sync card in Sumo's agent extension
// drives this profile's place on its sync chain with them, and tells sumo-link
// (/control/sync-chain) which chain this PC serves. Sync itself talks only to
// sumo-link's port on this PC (sumo_link::GetSyncServiceURL).

#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/string_util.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "brave/components/brave_sync/crypto/crypto.h"
#include "brave/components/brave_sync/sync_service_impl_helper.h"
#include "brave/components/brave_sync/time_limited_words.h"
#include "brave/components/sync/service/brave_sync_auth_manager.h"
#include "brave/components/sync/service/brave_sync_service_impl.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/extensions/api/sumo/sumo_api.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_link/sumo_link_prefs.h"
#include "chrome/browser/sync/device_info_sync_service_factory.h"
#include "chrome/browser/sync/sync_service_factory.h"
#include "chrome/common/extensions/api/sumo.h"
#include "components/sync/service/sync_service.h"
#include "components/sync/service/sync_user_settings.h"
#include "components/sync_device_info/device_info.h"
#include "components/sync_device_info/device_info_sync_service.h"
#include "components/sync_device_info/device_info_tracker.h"
#include "components/sync_device_info/local_device_info_provider.h"
#include "url/gurl.h"

namespace extensions::api {

namespace {

constexpr char kNoSync[] = "Sync is not available in this profile";
constexpr char kNotRunning[] =
    "Sync is not running. Try again once it has connected.";
constexpr base::TimeDelta kJoinTimeout = base::Seconds(60);

Profile* GetProfile(content::BrowserContext* context) {
  return Profile::FromBrowserContext(context);
}

// Null where sync can't run (incognito, guest, Tor).
syncer::BraveSyncServiceImpl* GetSyncService(Profile* profile) {
  if (!profile || !SyncServiceFactory::IsSyncAllowed(profile)) {
    return nullptr;
  }
  return static_cast<syncer::BraveSyncServiceImpl*>(
      SyncServiceFactory::GetForProfile(profile));
}

std::string CodeError(brave_sync::TimeLimitedWords::ValidationStatus status) {
  using Status = brave_sync::TimeLimitedWords::ValidationStatus;
  switch (status) {
    case Status::kExpired:
      return "This code has expired. Generate a new code on the other device.";
    case Status::kValidForTooLong:
      return "This code is not valid yet. Check the date and time on both "
             "devices.";
    case Status::kVersionDeprecated:
      return "This code is from an older version. Generate a new code on the "
             "other device.";
    case Status::kValid:
    case Status::kNotValidPureWords:
    case Status::kWrongWordsNumber:
      break;
  }
  return "This is not a valid sync code.";
}

// The chain's 24 seed words from a code: a time-limited code (25 words), or
// the plain seed (24 words), which sumo-link hands to this PC's other profiles
// after an encryption reset.
base::expected<std::string, std::string> SeedFromCode(const std::string& code) {
  const std::string trimmed(base::TrimWhitespaceASCII(code, base::TRIM_ALL));
  if (brave_sync::crypto::IsPassphraseValid(trimmed)) {
    return base::ok(trimmed);
  }
  auto words = brave_sync::TimeLimitedWords::Parse(trimmed);
  if (!words.has_value()) {
    return base::unexpected(CodeError(words.error()));
  }
  return base::ok(std::move(words).value());
}

}  // namespace

ExtensionFunction::ResponseAction SumoGetSyncStatusFunction::Run() {
  Profile* profile = GetProfile(browser_context());
  syncer::BraveSyncServiceImpl* service = GetSyncService(profile);

  sumo::SyncStatus status;
  status.available = service != nullptr;
  status.active = false;
  if (service) {
    status.chain_id = service->GetChainIdForSumo();
    status.active = service->GetTransportState() ==
                    syncer::SyncService::TransportState::ACTIVE;
    syncer::DeviceInfoSyncService* device_info_service =
        DeviceInfoSyncServiceFactory::GetForProfile(profile);
    if (device_info_service && !status.chain_id.empty()) {
      const syncer::DeviceInfo* local_device =
          device_info_service->GetLocalDeviceInfoProvider()
              ->GetLocalDeviceInfo();
      for (const syncer::DeviceInfo& device :
           device_info_service->GetDeviceInfoTracker()
               ->GetAllBraveDeviceInfo()) {
        sumo::SyncDevice entry;
        entry.guid = device.guid();
        entry.name = device.client_name();
        entry.type = device.GetDeviceTypeString();
        entry.os = device.GetOSString();
        entry.last_updated =
            device.last_updated_timestamp().InSecondsFSinceUnixEpoch();
        entry.is_current_device =
            local_device && local_device->guid() == device.guid();
        entry.supports_self_delete =
            !entry.is_current_device &&
            device.self_delete_support() ==
                syncer::SelfDeleteSupport::kSupported;
        status.devices.push_back(std::move(entry));
      }
    }
  }
  const GURL server_url =
      sumo_link::GetSyncServiceURL(g_browser_process->local_state());
  status.server_url = server_url.is_valid() ? server_url.spec() : "";
  return RespondNow(
      ArgumentList(sumo::GetSyncStatus::Results::Create(status)));
}

ExtensionFunction::ResponseAction SumoCreateSyncCodeFunction::Run() {
  syncer::BraveSyncServiceImpl* service =
      GetSyncService(GetProfile(browser_context()));
  if (!service) {
    return RespondNow(Error(kNoSync));
  }
  // The chain's seed, or a new one outside a chain (not kept: joinSyncChain
  // with the code starts that chain).
  const std::string seed = service->GetOrCreateSyncCode();
  if (seed.empty()) {
    return RespondNow(Error("The sync key could not be read"));
  }
  auto words = brave_sync::TimeLimitedWords::GenerateForNow(seed);
  if (!words.has_value()) {
    return RespondNow(Error("The sync code could not be created"));
  }
  sumo::SyncCode result;
  result.code = std::move(words).value();
  result.chain_id = syncer::BraveSyncAuthManager::ChainIdForSeedForSumo(seed);
  result.seed = seed;
  return RespondNow(
      ArgumentList(sumo::CreateSyncCode::Results::Create(result)));
}

ExtensionFunction::ResponseAction SumoGetSyncChainIdFunction::Run() {
  std::optional<sumo::GetSyncChainId::Params> params =
      sumo::GetSyncChainId::Params::Create(args());
  EXTENSION_FUNCTION_VALIDATE(params);
  auto seed = SeedFromCode(params->code);
  if (!seed.has_value()) {
    return RespondNow(Error(seed.error()));
  }
  return RespondNow(ArgumentList(sumo::GetSyncChainId::Results::Create(
      syncer::BraveSyncAuthManager::ChainIdForSeedForSumo(seed.value()))));
}

ExtensionFunction::ResponseAction SumoJoinSyncChainFunction::Run() {
  std::optional<sumo::JoinSyncChain::Params> params =
      sumo::JoinSyncChain::Params::Create(args());
  EXTENSION_FUNCTION_VALIDATE(params);
  syncer::BraveSyncServiceImpl* service =
      GetSyncService(GetProfile(browser_context()));
  if (!service) {
    return RespondNow(Error(kNoSync));
  }
  auto seed = SeedFromCode(params->code);
  if (!seed.has_value()) {
    return RespondNow(Error(seed.error()));
  }
  if (!service->GetChainIdForSumo().empty()) {
    return RespondNow(Error("Leave the current sync chain first"));
  }

  // As Brave's settings page: the result comes once this device appears on
  // the chain, or false if the chain was deleted.
  service->SetJoinChainResultCallback(
      base::BindOnce(&SumoJoinSyncChainFunction::OnJoinResult, this));
  if (!service->SetSyncCode(seed.value())) {
    return RespondNow(Error("The sync code could not be applied"));
  }
  service->GetUserSettings()->SetInitialSyncFeatureSetupComplete();

  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, base::BindOnce(&SumoJoinSyncChainFunction::OnTimeout, this),
      kJoinTimeout);
  return did_respond() ? AlreadyResponded() : RespondLater();
}

void SumoJoinSyncChainFunction::OnJoinResult(bool joined) {
  if (did_respond()) {
    return;
  }
  if (!joined) {
    Respond(Error("This sync chain was deleted. Start a new one or use "
                  "another device's code."));
    return;
  }
  Respond(ArgumentList(sumo::JoinSyncChain::Results::Create(true)));
}

void SumoJoinSyncChainFunction::OnTimeout() {
  if (did_respond()) {
    return;
  }
  // The join goes on in the background; getSyncStatus shows when it is active.
  Respond(Error("The sync server is not responding. Check that SumoLink is on."));
}

ExtensionFunction::ResponseAction SumoLeaveSyncChainFunction::Run() {
  Profile* profile = GetProfile(browser_context());
  syncer::BraveSyncServiceImpl* service = GetSyncService(profile);
  if (!service || service->GetChainIdForSumo().empty()) {
    return RespondNow(ArgumentList(sumo::LeaveSyncChain::Results::Create(true)));
  }
  brave_sync::ResetSync(
      service, DeviceInfoSyncServiceFactory::GetForProfile(profile),
      base::BindOnce(&SumoLeaveSyncChainFunction::OnLeft, this));
  return did_respond() ? AlreadyResponded() : RespondLater();
}

void SumoLeaveSyncChainFunction::OnLeft() {
  if (did_respond()) {
    return;
  }
  Respond(ArgumentList(sumo::LeaveSyncChain::Results::Create(true)));
}

ExtensionFunction::ResponseAction SumoRemoveSyncDeviceFunction::Run() {
  std::optional<sumo::RemoveSyncDevice::Params> params =
      sumo::RemoveSyncDevice::Params::Create(args());
  EXTENSION_FUNCTION_VALIDATE(params);
  if (params->guid.empty()) {
    return RespondNow(Error("No device was specified"));
  }
  Profile* profile = GetProfile(browser_context());
  syncer::BraveSyncServiceImpl* service = GetSyncService(profile);
  if (!service) {
    return RespondNow(Error(kNoSync));
  }
  if (service->GetTransportState() !=
      syncer::SyncService::TransportState::ACTIVE) {
    return RespondNow(Error(kNotRunning));
  }
  brave_sync::DeleteDevice(
      service, DeviceInfoSyncServiceFactory::GetForProfile(profile),
      params->guid);
  return RespondNow(
      ArgumentList(sumo::RemoveSyncDevice::Results::Create(true)));
}

}  // namespace extensions::api
