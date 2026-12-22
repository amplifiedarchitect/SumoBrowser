// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Renderer half of the DRM notice (chrome/browser/sumo_privacy/sumo_drm_notice.h).
// A frame asks the browser for its key systems the first time the page uses
// encrypted media. If that first answer has no Widevine, the browser is told once
// (mojom::SumoDrmNotice), so it can explain the missing DRM in the tab.

#ifndef CHROME_RENDERER_SUMO_PRIVACY_SUMO_DRM_NOTICE_WATCHER_H_
#define CHROME_RENDERER_SUMO_PRIVACY_SUMO_DRM_NOTICE_WATCHER_H_

#include "media/base/key_system_info.h"

namespace content {
class RenderFrame;
}  // namespace content

namespace sumo_privacy {

// Returns `cb` wrapped: it still receives every key-system update unchanged.
media::GetSupportedKeySystemsCB WatchForMissingWidevine(
    content::RenderFrame* render_frame,
    media::GetSupportedKeySystemsCB cb);

}  // namespace sumo_privacy

#endif  // CHROME_RENDERER_SUMO_PRIVACY_SUMO_DRM_NOTICE_WATCHER_H_
