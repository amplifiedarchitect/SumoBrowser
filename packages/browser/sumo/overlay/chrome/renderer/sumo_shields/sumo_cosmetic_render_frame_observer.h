// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Renderer-side half of Sumo Shields cosmetic/scriptlet filtering. At document
// start (before the page's own scripts run) it asks the browser for the
// scriptlet/cosmetic resources that match the committed URL and injects them:
//   - `injected_script` is run in the page's MAIN world (via a tiny isolated-
//     world harness that appends a <script> element), so scriptlets like the
//     YouTube ad pruners can mutate `window.ytInitialPlayerResponse` before the
//     player reads it.
//   - `hide_selectors` are applied as a user stylesheet (static element hiding).
//
// Constructed for every frame by ChromeContentRendererClient::RenderFrameCreated
// and driven from ChromeContentRendererClient::RunScriptsAtDocumentStart, which
// looks the instance up via RenderFrameObserverTracker.

#ifndef CHROME_RENDERER_SUMO_SHIELDS_SUMO_COSMETIC_RENDER_FRAME_OBSERVER_H_
#define CHROME_RENDERER_SUMO_SHIELDS_SUMO_COSMETIC_RENDER_FRAME_OBSERVER_H_

#include <stdint.h>

#include <optional>
#include <string>
#include <vector>

#include "chrome/common/sumo_shields/sumo_cosmetic_filters.mojom.h"
#include "content/public/renderer/render_frame_observer.h"
#include "content/public/renderer/render_frame_observer_tracker.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/values.h"
#include "mojo/public/cpp/bindings/remote.h"

class GURL;

namespace sumo_shields {

class SumoCosmeticRenderFrameObserver
    : public content::RenderFrameObserver,
      public content::RenderFrameObserverTracker<
          SumoCosmeticRenderFrameObserver> {
 public:
  SumoCosmeticRenderFrameObserver(content::RenderFrame* render_frame,
                                  int32_t isolated_world_id);
  SumoCosmeticRenderFrameObserver(const SumoCosmeticRenderFrameObserver&) =
      delete;
  SumoCosmeticRenderFrameObserver& operator=(
      const SumoCosmeticRenderFrameObserver&) = delete;
  ~SumoCosmeticRenderFrameObserver() override;

  // Called by ChromeContentRendererClient at document start.
  void RunScriptsAtDocumentStart();

 private:
  // content::RenderFrameObserver:
  void OnDestruct() override;

  bool EnsureRemote();
  // Sets the frame's fingerprinting seed (ContentSettingsAgentImpl, read by
  // Blink's farbling) for the new document, before any page script runs.
  void UpdateFarblingToken(const GURL& url);
  void InjectScriptlets(const std::string& injected_script);
  void InjectHideSelectors(const std::vector<std::string>& selectors);

  // Dynamic element hiding (Brave's content_cosmetic mutation observer, the
  // generic-rule part): a mutation observer in the isolated world collects
  // every class and id the document shows; each batch goes to the browser's
  // engine (HiddenClassIdSelectors) and the matching generic rules are hidden
  // with a user stylesheet, so an ad inserted after load is hidden too.
  void StartClassIdObserver();
  void PollClassIds(uint64_t document);
  void OnClassIds(uint64_t document,
                  std::optional<base::Value> result,
                  base::TimeTicks start_time);
  void OnHiddenSelectors(uint64_t document,
                         const std::vector<std::string>& selectors);

  // Isolated world used as the injection vehicle (the scriptlet itself runs in
  // the main world; only the <script>-appending harness runs here).
  const int32_t isolated_world_id_;

  mojo::Remote<mojom::SumoCosmeticFilters> remote_;

  // Counts documents, so an answer meant for the frame's previous document is
  // dropped; and that document's `#@#` exceptions.
  uint64_t document_ = 0;
  std::vector<std::string> exceptions_;

  base::WeakPtrFactory<SumoCosmeticRenderFrameObserver> weak_factory_{this};
};

}  // namespace sumo_shields

#endif  // CHROME_RENDERER_SUMO_SHIELDS_SUMO_COSMETIC_RENDER_FRAME_OBSERVER_H_
