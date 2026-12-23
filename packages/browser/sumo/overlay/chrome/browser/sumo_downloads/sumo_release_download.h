// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_DOWNLOADS_SUMO_RELEASE_DOWNLOAD_H_
#define CHROME_BROWSER_SUMO_DOWNLOADS_SUMO_RELEASE_DOWNLOAD_H_

#include "base/functional/callback_forward.h"

namespace download {
class DownloadItem;
}

namespace sumo_downloads {

// For a finished download from one of our releases (ReleaseAssetForUrlChain):
// fetches the release's published digests and runs `done`, later, with whether
// the file's SHA-256 matches. Returns false, without running `done`, for any
// other download.
bool StartReleaseDownloadCheck(download::DownloadItem* item,
                               base::OnceCallback<void(bool verified)> done);

}  // namespace sumo_downloads

#endif  // CHROME_BROWSER_SUMO_DOWNLOADS_SUMO_RELEASE_DOWNLOAD_H_
