// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_TOR_SUMO_TOR_BRIDGES_H_
#define CHROME_BROWSER_SUMO_TOR_SUMO_TOR_BRIDGES_H_

#include <string>
#include <vector>

#include "base/files/file_path.h"

class PrefRegistrySimple;
class PrefService;

namespace sumo_tor {

// Tor bridges (Settings › Advanced › Tor, "Use bridges"), for networks that
// block Tor: Local State, so every profile's Tor windows use the same tor.
//   sumo.tor.bridges         "off" (default), "obfs4", "snowflake" or "custom"
//   sumo.tor.custom_bridges  the user's own bridge lines, one a line, as
//                            bridges.torproject.org gives them
inline constexpr char kBridgesPref[] = "sumo.tor.bridges";
inline constexpr char kCustomBridgesPref[] = "sumo.tor.custom_bridges";

void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

// The bridge setting as tor needs it, read on the UI thread.
struct BridgeConfig {
  std::string mode;    // "off", "obfs4", "snowflake" or "custom"
  std::string custom;  // the custom lines
};
BridgeConfig ReadBridgeConfig(const PrefService* local_state);

// tor's command-line arguments for `config` (none when off). The built-in
// obfs4 and snowflake bridges come from the Tor Expert Bundle's
// pt_config.json in `tor_dir`, the pluggable transports run lyrebird from
// there (tor's working directory). Blocking: reads pt_config.json. `error`
// says why there are none when bridges are on but unusable.
std::vector<std::string> BridgeArgs(const base::FilePath& tor_dir,
                                    const BridgeConfig& config,
                                    std::string* error);

}  // namespace sumo_tor

#endif  // CHROME_BROWSER_SUMO_TOR_SUMO_TOR_BRIDGES_H_
