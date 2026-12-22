// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/adblock_engine.h"

#include <string>
#include <utility>
#include <vector>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/logging.h"
#include "chrome/browser/sumo_shields/default_filter_list.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "url/origin.h"

namespace sumo_shields {

using net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES;

bool AdblockEngine::domain_resolver_installed_ = false;

namespace {

// The updated copy of `name` when the updater installed a complete set (its
// manifest.json is written last), else the bundled one.
base::FilePath ListPath(const base::FilePath& assets_dir,
                        const base::FilePath& updated_dir,
                        const char* name) {
  if (!updated_dir.empty() &&
      base::PathExists(updated_dir.AppendASCII("manifest.json")) &&
      base::PathExists(updated_dir.AppendASCII(name))) {
    return updated_dir.AppendASCII(name);
  }
  return assets_dir.AppendASCII(name);
}

}  // namespace

AdblockEngine::AdblockEngine() : engine_(adblock::new_engine()) {
  DETACH_FROM_SEQUENCE(sequence_checker_);
}

AdblockEngine::~AdblockEngine() = default;

bool AdblockEngine::Initialize(const base::FilePath& assets_dir,
                               const base::FilePath& updated_dir) {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
  std::string combined = GetDefaultFilterList();

  // The bundled network/cosmetic corpus plus the scriptlet-rule list. Both are
  // staged next to the executable by GN copy() targets; either may be absent in
  // a stripped build, in which case we fall back to whatever loaded.
  for (const char* name : {"sumo_filters.txt", "sumo_scriptlets.txt"}) {
    std::string bundled;
    const base::FilePath path = ListPath(assets_dir, updated_dir, name);
    if (base::ReadFileToString(path, &bundled) && !bundled.empty()) {
      combined.append("\n");
      combined.append(bundled);
      LOG(INFO) << "sumo_shields: loaded bundled filter list (" << bundled.size()
                << " bytes) from " << path.AsUTF8Unsafe();
    } else {
      LOG(WARNING) << "sumo_shields: bundled filter list missing at "
                   << path.AsUTF8Unsafe();
    }
  }

  // Extra rules from a file named on the command line (the Shields checks,
  // or a user's own list); they only add blocking.
  const base::FilePath extra_path =
      base::CommandLine::ForCurrentProcess()->GetSwitchValuePath(
          "sumo-shields-extra-rules");
  if (!extra_path.empty()) {
    std::string extra;
    if (base::ReadFileToString(extra_path, &extra) && !extra.empty()) {
      combined.append("\n");
      combined.append(extra);
      LOG(INFO) << "sumo_shields: loaded extra rules (" << extra.size()
                << " bytes) from " << extra_path.AsUTF8Unsafe();
    }
  }

  if (!LoadFromText(combined)) {
    return false;
  }

  // Load the scriptlet resource library so `##+js(...)` rules resolve to actual
  // JS in UrlCosmeticResources(). Without this the cosmetic layer is inert.
  std::string resources_json;
  const base::FilePath resources_path =
      ListPath(assets_dir, updated_dir, "sumo_resources.json");
  if (base::ReadFileToString(resources_path, &resources_json) &&
      !resources_json.empty()) {
    LoadResources(resources_json);
    LOG(INFO) << "sumo_shields: loaded scriptlet resources ("
              << resources_json.size() << " bytes) from "
              << resources_path.AsUTF8Unsafe();
  } else {
    LOG(WARNING) << "sumo_shields: scriptlet resources missing at "
                 << resources_path.AsUTF8Unsafe()
                 << "; scriptlet injection (e.g. YouTube) disabled";
  }
  return true;
}

void AdblockEngine::LoadResources(const std::string& resources_json) {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
  // cxx maps the Rust `&CxxString` parameter to `const std::string&`, and the
  // returned `Box<BraveCoreResourceStorage>` to a `rust::Box`; deref to pass the
  // storage by reference into the engine.
  engine_->use_resource_storage(*adblock::new_resource_storage(resources_json));
}

bool AdblockEngine::LoadFromText(const std::string& filter_text) {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);

  // Install the Chromium-backed domain resolver exactly once, before building
  // any engine. Without it adblock-rust cannot compute registrable domains.
  if (!domain_resolver_installed_) {
    domain_resolver_installed_ = adblock::set_domain_resolver();
    if (!domain_resolver_installed_) {
      LOG(ERROR) << "sumo_shields: failed to install adblock domain resolver";
    }
  }

  std::vector<uint8_t> bytes(filter_text.begin(), filter_text.end());
  adblock::BoxEngineResult result = adblock::engine_with_rules(bytes);
  if (result.result_kind != adblock::ResultKind::Success) {
    LOG(ERROR) << "sumo_shields: engine build failed: "
               << std::string(result.error_message);
    loaded_ = false;
    return false;
  }
  engine_ = std::move(result.value);
  loaded_ = true;
  return true;
}

bool AdblockEngine::ShouldBlock(const GURL& url,
                                const std::string& source_host,
                                const std::string& request_type,
                                const std::string& method) {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
  if (!loaded_ || !url.is_valid()) {
    return false;
  }

  // Determine third-party here so adblock-rust doesn't have to. Mirrors Brave's
  // AdBlockEngine::ShouldStartRequest: compare the request URL against an origin
  // synthesised from the document's top-level host.
  const bool third_party = !net::registry_controlled_domains::SameDomainOrHost(
      url, url::Origin::CreateFromNormalizedTuple("https", source_host, 80),
      INCLUDE_PRIVATE_REGISTRIES);

  const adblock::BlockerResult result =
      engine_->matches(url.spec(), std::string(url.host()), source_host,
                       request_type, third_party, method,
                       /*previously_matched_rule=*/false,
                       /*force_check_exceptions=*/true);

  const bool blocked =
      result.important || (result.matched && !result.has_exception);
  if (blocked) {
    ++blocked_count_;
    VLOG(1) << "sumo_shields: BLOCKED [" << request_type << "] " << url.spec()
            << " (on " << source_host << ") total=" << blocked_count_;
  }
  return blocked;
}

std::string AdblockEngine::UrlCosmeticResources(const std::string& url_spec) {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
  if (!loaded_) {
    return "{}";
  }
  std::string result(engine_->url_cosmetic_resources(url_spec));
  VLOG(1) << "sumo_shields: url_cosmetic_resources(" << url_spec << ") -> "
          << result.size() << " bytes";
  return result;
}

std::vector<std::string> AdblockEngine::HiddenClassIdSelectors(
    const std::vector<std::string>& classes,
    const std::vector<std::string>& ids,
    const std::vector<std::string>& exceptions) {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
  std::vector<std::string> selectors;
  if (!loaded_) {
    return selectors;
  }
  auto result = engine_->hidden_class_id_selectors(classes, ids, exceptions);
  if (result.result_kind != adblock::ResultKind::Success) {
    LOG(ERROR) << "sumo_shields: hidden_class_id_selectors failed: "
               << std::string(result.error_message);
    return selectors;
  }
  selectors.reserve(result.value.size());
  for (const auto& selector : result.value) {
    selectors.emplace_back(selector);
  }
  return selectors;
}

}  // namespace sumo_shields
