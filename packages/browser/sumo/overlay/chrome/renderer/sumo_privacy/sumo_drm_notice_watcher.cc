// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/renderer/sumo_privacy/sumo_drm_notice_watcher.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/ref_counted.h"
#include "chrome/common/sumo_privacy/sumo_drm_notice.mojom.h"
#include "content/public/renderer/render_frame.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"

namespace sumo_privacy {

namespace {

// third_party/widevine/cdm/widevine_cdm_common.h kWidevineKeySystem.
constexpr char kWidevineKeySystem[] = "com.widevine.alpha";

struct WatchState : base::RefCounted<WatchState> {
  mojo::Remote<mojom::SumoDrmNotice> host;
  bool first_answer_seen = false;

 private:
  friend class base::RefCounted<WatchState>;
  ~WatchState() = default;
};

void OnKeySystems(scoped_refptr<WatchState> state,
                  media::GetSupportedKeySystemsCB cb,
                  media::KeySystemInfos key_systems,
                  base::flat_set<std::string> pending_key_systems) {
  // Only the first complete answer: a later one means the CDM list changed,
  // e.g. Widevine finished downloading after the user turned the switch on.
  // Widevine still being checked (pending) is not missing.
  if (!state->first_answer_seen &&
      !pending_key_systems.contains(kWidevineKeySystem)) {
    state->first_answer_seen = true;
    const bool has_widevine = std::ranges::any_of(
        key_systems, [](const std::unique_ptr<media::KeySystemInfo>& info) {
          return info && info->GetBaseKeySystemName() == kWidevineKeySystem;
        });
    if (!has_widevine && state->host.is_bound()) {
      state->host->WidevineUnavailable();
    }
  }
  cb.Run(std::move(key_systems), std::move(pending_key_systems));
}

}  // namespace

media::GetSupportedKeySystemsCB WatchForMissingWidevine(
    content::RenderFrame* render_frame,
    media::GetSupportedKeySystemsCB cb) {
  auto state = base::MakeRefCounted<WatchState>();
  if (render_frame) {
    render_frame->GetBrowserInterfaceBroker().GetInterface(
        state->host.BindNewPipeAndPassReceiver());
  }
  return base::BindRepeating(&OnKeySystems, std::move(state), std::move(cb));
}

}  // namespace sumo_privacy
