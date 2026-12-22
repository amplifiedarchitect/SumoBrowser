// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/sumo_cosmetic_filters_host.h"

#include <optional>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/values.h"
#include "chrome/browser/sumo_shields/adblock_service_factory.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/render_frame_host.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "url/gurl.h"

namespace sumo_shields {

SumoCosmeticFiltersHost::SumoCosmeticFiltersHost(
    base::WeakPtr<AdblockService> service,
    content::GlobalRenderFrameHostId frame_id)
    : service_(std::move(service)), frame_id_(frame_id) {}

SumoCosmeticFiltersHost::~SumoCosmeticFiltersHost() = default;

// static
void SumoCosmeticFiltersHost::Bind(
    content::RenderFrameHost* frame_host,
    mojo::PendingReceiver<mojom::SumoCosmeticFilters> receiver) {
  AdblockService* service = AdblockServiceFactory::GetForBrowserContext(
      frame_host->GetBrowserContext());
  base::WeakPtr<AdblockService> weak_service =
      service ? service->GetWeakPtr() : base::WeakPtr<AdblockService>();
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<SumoCosmeticFiltersHost>(std::move(weak_service),
                                                frame_host->GetGlobalId()),
      std::move(receiver));
}

std::string SumoCosmeticFiltersHost::TopHostFor(const GURL& url) const {
  // A top-level frame asks for its own new document at document start, which
  // the browser may not have recorded as committed yet: the URL is the page.
  // A sub-frame exists only inside a committed page.
  content::RenderFrameHost* frame = content::RenderFrameHost::FromID(frame_id_);
  if (!frame || !frame->GetParentOrOuterDocument()) {
    return std::string(url.host());
  }
  return frame->GetOutermostMainFrame()->GetLastCommittedOrigin().host();
}

void SumoCosmeticFiltersHost::GetCosmeticResources(
    const std::string& url,
    GetCosmeticResourcesCallback callback) {
  const GURL document_url(url);
  if (!service_ || !service_->IsCategoryOnForHost(TopHostFor(document_url),
                                                 Category::kAds)) {
    std::move(callback).Run(mojom::CosmeticResources::New());
    return;
  }
  service_->GetCosmeticResources(
      document_url,
      base::BindOnce(&SumoCosmeticFiltersHost::OnResources,
                     weak_factory_.GetWeakPtr(), std::move(callback)));
}

void SumoCosmeticFiltersHost::GetFarblingToken(
    const std::string& url,
    GetFarblingTokenCallback callback) {
  if (!service_) {
    std::move(callback).Run(base::Token());
    return;
  }
  // The same top-level page the cosmetic filters go by: the frame's own new
  // document for a top-level frame, else the outermost main frame's page.
  const GURL document_url(url);
  content::RenderFrameHost* frame = content::RenderFrameHost::FromID(frame_id_);
  const GURL top_url =
      (!frame || !frame->GetParentOrOuterDocument())
          ? document_url
          : frame->GetOutermostMainFrame()->GetLastCommittedOrigin().GetURL();
  std::move(callback).Run(service_->FarblingTokenFor(top_url));
}

void SumoCosmeticFiltersHost::HiddenClassIdSelectors(
    const std::vector<std::string>& classes,
    const std::vector<std::string>& ids,
    const std::vector<std::string>& exceptions,
    HiddenClassIdSelectorsCallback callback) {
  // Asked only by a committed document, so its page is the outermost main
  // frame's committed origin (the frame's own for a top-level frame).
  content::RenderFrameHost* frame = content::RenderFrameHost::FromID(frame_id_);
  if (!service_ || !frame || (classes.empty() && ids.empty()) ||
      !service_->IsCategoryOnForHost(
          frame->GetOutermostMainFrame()->GetLastCommittedOrigin().host(),
          Category::kAds)) {
    std::move(callback).Run({});
    return;
  }
  service_->HiddenClassIdSelectors(classes, ids, exceptions,
                                   std::move(callback));
}

void SumoCosmeticFiltersHost::OnResources(GetCosmeticResourcesCallback callback,
                                          std::string resources_json) {
  auto out = mojom::CosmeticResources::New();

  std::optional<base::DictValue> dict =
      base::JSONReader::ReadDict(resources_json, base::JSON_PARSE_RFC);
  if (dict) {
    if (const std::string* script = dict->FindString("injected_script")) {
      out->injected_script = *script;
    }
    if (const base::ListValue* selectors = dict->FindList("hide_selectors")) {
      for (const base::Value& sel : *selectors) {
        if (sel.is_string()) {
          out->hide_selectors.push_back(sel.GetString());
        }
      }
    }
    if (const base::ListValue* exceptions = dict->FindList("exceptions")) {
      for (const base::Value& sel : *exceptions) {
        if (sel.is_string()) {
          out->exceptions.push_back(sel.GetString());
        }
      }
    }
    out->generichide = dict->FindBool("generichide").value_or(false);
  }

  std::move(callback).Run(std::move(out));
}

}  // namespace sumo_shields
