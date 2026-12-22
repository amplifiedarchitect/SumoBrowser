// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_tor/sumo_tor_bridges.h"

#include <set>
#include <string_view>

#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/values.h"
#include "build/build_config.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"

namespace sumo_tor {

namespace {

#if BUILDFLAG(IS_WIN)
constexpr char kLyrebird[] = "lyrebird.exe";
#else
constexpr char kLyrebird[] = "./lyrebird";
#endif

// The transport a bridge line uses: its first word unless that is an address
// (a plain relay used as a bridge).
std::string TransportOf(std::string_view line) {
  const std::string_view word = line.substr(0, line.find(' '));
  if (word.find(':') != std::string_view::npos ||
      word.find('.') != std::string_view::npos) {
    return std::string();
  }
  return std::string(word);
}

}  // namespace

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterStringPref(kBridgesPref, "off");
  registry->RegisterStringPref(kCustomBridgesPref, std::string());
}

BridgeConfig ReadBridgeConfig(const PrefService* local_state) {
  BridgeConfig config;
  config.mode = "off";
  if (local_state && local_state->FindPreference(kBridgesPref)) {
    config.mode = local_state->GetString(kBridgesPref);
    config.custom = local_state->GetString(kCustomBridgesPref);
  }
  return config;
}

std::vector<std::string> BridgeArgs(const base::FilePath& tor_dir,
                                    const BridgeConfig& config,
                                    std::string* error) {
  std::vector<std::string> lines;
  if (config.mode == "obfs4" || config.mode == "snowflake") {
    std::string json;
    std::optional<base::DictValue> pt;
    if (base::ReadFileToString(tor_dir.AppendASCII("pt_config.json"), &json)) {
      pt = base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
    }
    const base::ListValue* built_in =
        pt ? pt->FindListByDottedPath("bridges." + config.mode) : nullptr;
    if (built_in) {
      for (const base::Value& line : *built_in) {
        if (line.is_string()) {
          lines.push_back(line.GetString());
        }
      }
    }
  } else if (config.mode == "custom") {
    for (std::string_view line : base::SplitStringPiece(
             config.custom, "\r\n", base::TRIM_WHITESPACE,
             base::SPLIT_WANT_NONEMPTY)) {
      if (line.starts_with("#")) {
        continue;
      }
      // bridges.torproject.org's lines, with or without torrc's "Bridge ".
      if (base::StartsWith(line, "bridge ",
                           base::CompareCase::INSENSITIVE_ASCII)) {
        line = base::TrimWhitespaceASCII(line.substr(7), base::TRIM_LEADING);
      }
      lines.emplace_back(line);
    }
  } else {
    return {};
  }
  if (lines.empty()) {
    *error = config.mode == "custom"
                 ? "Use bridges is on, but no bridge lines are set"
                 : "The built-in bridges are missing from this Sumo install";
    return {};
  }

  std::set<std::string> transports;
  for (const std::string& line : lines) {
    if (std::string transport = TransportOf(line); !transport.empty()) {
      transports.insert(std::move(transport));
    }
  }
  std::vector<std::string> args = {"--UseBridges", "1"};
  if (!transports.empty()) {
    // lyrebird carries every transport Sumo offers (obfs4, snowflake,
    // webtunnel, meek_lite); tor starts it only for the ones in use.
    if (!base::PathExists(tor_dir.AppendASCII(kLyrebird))) {
      *error = "lyrebird (Tor's bridge helper) is missing from this Sumo install";
      return {};
    }
    args.push_back("--ClientTransportPlugin");
    args.push_back(base::JoinString(
                       std::vector<std::string>(transports.begin(),
                                                transports.end()),
                       ",") +
                   " exec " + kLyrebird);
  }
  for (const std::string& line : lines) {
    args.push_back("--Bridge");
    args.push_back(line);
  }
  return args;
}

}  // namespace sumo_tor
