// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_REQUEST_UTIL_H_
#define CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_REQUEST_UTIL_H_

#include <string>

#include "services/network/public/mojom/fetch_api.mojom-shared.h"

namespace sumo_shields {

// Maps a Fetch request destination to the request-type token adblock-rust
// expects ("script", "image", "stylesheet", "sub_frame", "xhr", ...).
std::string RequestDestinationToAdblockType(
    network::mojom::RequestDestination destination);

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_REQUEST_UTIL_H_
