// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Browser-process implementation of the SumoCosmeticFilters mojo interface. It
// is bound per-RenderFrameHost and forwards the renderer's document-start
// request to the per-profile AdblockService (which owns the adblock engine on a
// background sequence), parsing the engine's JSON UrlSpecificResources into the
// mojo struct. One instance per frame pipe; self-owned.

#ifndef CHROME_BROWSER_SUMO_SHIELDS_SUMO_COSMETIC_FILTERS_HOST_H_
#define CHROME_BROWSER_SUMO_SHIELDS_SUMO_COSMETIC_FILTERS_HOST_H_

#include <string>
#include <vector>

#include "base/memory/weak_ptr.h"
#include "chrome/browser/sumo_shields/adblock_service.h"
#include "chrome/common/sumo_shields/sumo_cosmetic_filters.mojom.h"
#include "content/public/browser/global_routing_id.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"

class GURL;

namespace content {
class RenderFrameHost;
}  // namespace content

namespace sumo_shields {

class SumoCosmeticFiltersHost : public mojom::SumoCosmeticFilters {
 public:
  SumoCosmeticFiltersHost(base::WeakPtr<AdblockService> service,
                          content::GlobalRenderFrameHostId frame_id);
  SumoCosmeticFiltersHost(const SumoCosmeticFiltersHost&) = delete;
  SumoCosmeticFiltersHost& operator=(const SumoCosmeticFiltersHost&) = delete;
  ~SumoCosmeticFiltersHost() override;

  // Binds a new self-owned host for `frame_host` to `receiver`. Looks up the
  // AdblockService for the frame's profile; if shields are absent the host
  // still binds and returns empty resources. UI thread.
  static void Bind(
      content::RenderFrameHost* frame_host,
      mojo::PendingReceiver<mojom::SumoCosmeticFilters> receiver);

  // mojom::SumoCosmeticFilters:
  void GetCosmeticResources(const std::string& url,
                            GetCosmeticResourcesCallback callback) override;
  void GetFarblingToken(const std::string& url,
                        GetFarblingTokenCallback callback) override;
  void HiddenClassIdSelectors(
      const std::vector<std::string>& classes,
      const std::vector<std::string>& ids,
      const std::vector<std::string>& exceptions,
      HiddenClassIdSelectorsCallback callback) override;

 private:
  void OnResources(GetCosmeticResourcesCallback callback,
                   std::string resources_json);

  // The top-level host of the page the frame's document `url` belongs to.
  std::string TopHostFor(const GURL& url) const;

  base::WeakPtr<AdblockService> service_;
  const content::GlobalRenderFrameHostId frame_id_;
  base::WeakPtrFactory<SumoCosmeticFiltersHost> weak_factory_{this};
};

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_SUMO_COSMETIC_FILTERS_HOST_H_
