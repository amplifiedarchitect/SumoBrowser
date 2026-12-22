// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/adblock_request_util.h"

namespace sumo_shields {

using network::mojom::RequestDestination;

std::string RequestDestinationToAdblockType(RequestDestination destination) {
  switch (destination) {
    case RequestDestination::kDocument:
      return "main_frame";
    case RequestDestination::kIframe:
    case RequestDestination::kFrame:
    case RequestDestination::kFencedframe:
      return "sub_frame";
    case RequestDestination::kStyle:
    case RequestDestination::kXslt:
      return "stylesheet";
    case RequestDestination::kScript:
    case RequestDestination::kWorker:
    case RequestDestination::kSharedWorker:
    case RequestDestination::kServiceWorker:
    case RequestDestination::kAudioWorklet:
    case RequestDestination::kPaintWorklet:
      return "script";
    case RequestDestination::kImage:
      return "image";
    case RequestDestination::kFont:
      return "font";
    case RequestDestination::kObject:
    case RequestDestination::kEmbed:
      return "object";
    case RequestDestination::kAudio:
    case RequestDestination::kVideo:
    case RequestDestination::kTrack:
      return "media";
    case RequestDestination::kEmpty:
      // fetch() / XMLHttpRequest carry an empty destination.
      return "xhr";
    case RequestDestination::kReport:
      return "ping";
    default:
      return "other";
  }
}

}  // namespace sumo_shields
