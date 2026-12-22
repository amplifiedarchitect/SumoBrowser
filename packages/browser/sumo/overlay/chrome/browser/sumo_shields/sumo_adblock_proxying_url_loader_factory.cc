// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/sumo_adblock_proxying_url_loader_factory.h"

#include <algorithm>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/task/sequenced_task_runner.h"
#include "base/logging.h"
#include "chrome/browser/sumo_shields/adblock_service_factory.h"
#include "chrome/browser/sumo_shields/sumo_shields_tab_helper.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "net/base/ip_address.h"
#include "net/base/isolation_info.h"
#include "net/base/net_errors.h"
#include "net/base/url_util.h"
#include "services/network/public/cpp/url_loader_completion_status.h"
#include "services/network/public/cpp/url_loader_factory_builder.h"

namespace sumo_shields {

namespace {
// RepeatDelay (header): a retry loop on one blocked URL is slowed from
// thousands a second to one every kMaxRepeatDelay within a minute; a page
// that asks for a blocked URL a few times never waits.
constexpr int kFreeRepeats = 10;
constexpr base::TimeDelta kFirstRepeatDelay = base::Milliseconds(250);
constexpr base::TimeDelta kMaxRepeatDelay = base::Seconds(30);
constexpr base::TimeDelta kRepeatQuiet = base::Seconds(60);
constexpr size_t kMaxRepeatUrls = 256;
// A page firing blocked requests without waiting for each answer is not
// slowed by holding them; past this many held answers, answer at once.
constexpr int kMaxHeld = 64;
}  // namespace

// static
void SumoAdblockProxyingURLLoaderFactory::MaybeProxyRequest(
    content::RenderFrameHost* frame,
    content::BrowserContext* browser_context,
    bool is_navigation,
    const url::Origin& request_initiator,
    const net::IsolationInfo& isolation_info,
    network::URLLoaderFactoryBuilder& factory_builder) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);

  if (!browser_context) {
    return;
  }
  AdblockService* service =
      AdblockServiceFactory::GetForBrowserContext(browser_context);
  if (!service || !service->IsEnabledAnywhere()) {
    return;
  }
  // A top-level frame's navigation factory only loads the page itself, which
  // is never blocked.
  if (is_navigation && frame && !frame->GetParentOrOuterDocument()) {
    return;
  }

  // The party whose document makes the requests, for requests that carry no
  // initiator of their own: for a sub-frame's navigation the frame that embeds
  // it, else the document this factory serves. Never just the outermost page:
  // a third-party frame inside another third-party frame is its own party
  // (Brave and uBO match $third-party and $domain= by the frame's document).
  // Which site's Shields settings apply is TopHostFor() (the top-level page).
  std::string source_host;
  if (is_navigation && frame && frame->GetParentOrOuterDocument()) {
    source_host = frame->GetParentOrOuterDocument()
                      ->GetLastCommittedOrigin()
                      .host();
  } else if (!request_initiator.opaque()) {
    source_host = request_initiator.host();
  } else if (frame) {
    source_host = frame->GetLastCommittedOrigin().host();
  }

  std::string top_host;
  const std::optional<url::Origin>& top_frame = isolation_info.top_frame_origin();
  if (top_frame && !top_frame->opaque()) {
    top_host = top_frame->host();
  } else if (frame) {
    top_host = frame->GetOutermostMainFrame()->GetLastCommittedOrigin().host();
  }

  content::WebContents* web_contents =
      frame ? content::WebContents::FromRenderFrameHost(frame) : nullptr;

  auto [receiver, target] = factory_builder.Append();
  // Self-owned; cleaned up in MaybeDestroySelf().
  new SumoAdblockProxyingURLLoaderFactory(
      service->GetWeakPtr(),
      web_contents ? web_contents->GetWeakPtr()
                   : base::WeakPtr<content::WebContents>(),
      std::move(source_host), std::move(top_host), std::move(receiver),
      std::move(target));
}

SumoAdblockProxyingURLLoaderFactory::SumoAdblockProxyingURLLoaderFactory(
    base::WeakPtr<AdblockService> service,
    base::WeakPtr<content::WebContents> web_contents,
    std::string source_host,
    std::string top_host,
    mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver,
    mojo::PendingRemote<network::mojom::URLLoaderFactory> target)
    : service_(std::move(service)),
      web_contents_(std::move(web_contents)),
      source_host_(std::move(source_host)),
      top_host_(std::move(top_host)) {
  target_factory_.Bind(std::move(target));
  target_factory_.set_disconnect_handler(
      base::BindOnce(&SumoAdblockProxyingURLLoaderFactory::OnTargetFactoryError,
                     base::Unretained(this)));
  proxy_receivers_.Add(this, std::move(receiver));
  proxy_receivers_.set_disconnect_handler(base::BindRepeating(
      &SumoAdblockProxyingURLLoaderFactory::OnProxyBindingError,
      base::Unretained(this)));
}

SumoAdblockProxyingURLLoaderFactory::~SumoAdblockProxyingURLLoaderFactory() =
    default;

std::string SumoAdblockProxyingURLLoaderFactory::TopHostFor(
    const network::ResourceRequest& request,
    const std::string& source_host) const {
  if (!top_host_.empty()) {
    return top_host_;
  }
  // Navigation requests (sub-frames here) carry the page's IsolationInfo.
  if (request.trusted_params) {
    const std::optional<url::Origin>& top_frame =
        request.trusted_params->isolation_info.top_frame_origin();
    if (top_frame && !top_frame->opaque()) {
      return top_frame->host();
    }
  }
  return source_host_.empty() ? source_host : source_host_;
}

void SumoAdblockProxyingURLLoaderFactory::CreateLoaderAndStart(
    mojo::PendingReceiver<network::mojom::URLLoader> loader,
    int32_t request_id,
    uint32_t options,
    const network::ResourceRequest& request,
    mojo::PendingRemote<network::mojom::URLLoaderClient> client,
    const net::MutableNetworkTrafficAnnotationTag& traffic_annotation) {
  // Determine the first-party host for THIS request. Prefer the per-request
  // initiator origin (set by the renderer from the actual document), fall back
  // to the factory-creation snapshot, and as a last resort treat the request as
  // first-party to itself so party-agnostic rules (||host^) still match. A
  // subresource is NEVER skipped for want of a first party: that lets ads
  // through.
  std::string source_host;
  if (request.request_initiator && !request.request_initiator->opaque()) {
    source_host = request.request_initiator->host();
  }
  if (source_host.empty()) {
    source_host = source_host_;
  }
  if (source_host.empty()) {
    source_host = request.url.host();
  }

  // Never block requests to LOCAL/PRIVATE network services. Ad/tracker filter
  // lists (EasyList, brave-main-list, ...) target public web resources; applying
  // them to loopback/private hosts wrongly kills the browser's own backend:
  // brave-main-list matches 127.0.0.1 requests coming from the agent
  // extension's (third-party) origin, so the assistant's own calls to its
  // server would end in ERR_BLOCKED_BY_CLIENT. Exempt localhost + any
  // non-publicly-routable IP (loopback, RFC1918 private, link-local) so the
  // agent server, MCP servers, llama-supervisor and LAN devices are never
  // ad-blocked.
  bool is_local_service = net::IsLocalhost(request.url);
  if (!is_local_service) {
    net::IPAddress ip;
    if (ip.AssignFromIPLiteral(request.url.HostNoBrackets()) &&
        !ip.IsPubliclyRoutable()) {
      is_local_service = true;
    }
  }

  // Never block the top-level document navigation itself (that would break the
  // page) or non-http(s) schemes -- pass those through. IMPORTANT: do NOT gate
  // on request.is_outermost_main_frame here: that flag is true for the main
  // document AND every subresource it loads, so using it skipped essentially
  // every ad/tracker on the top-level page. The actual top-level document is the one whose
  // destination is kDocument; sub-frames (kIframe) and all subresources are
  // still evaluated.
  const bool is_top_level_document =
      request.destination == network::mojom::RequestDestination::kDocument;
  if (!service_ || is_top_level_document || is_local_service ||
      !request.url.SchemeIsHTTPOrHTTPS() || source_host.empty() ||
      !service_->IsCategoryOnForHost(TopHostFor(request, source_host),
                                     Category::kAds)) {
    ForwardToTarget(std::move(loader), request_id, options, request,
                    std::move(client), traffic_annotation);
    return;
  }

  VLOG(1) << "sumo_shields(proxy): eval dest="
          << static_cast<int>(request.destination) << " src=" << source_host
          << " url=" << request.url.spec();

  ++pending_;
  service_->ShouldBlock(
      request.url, source_host, request.destination, request.method,
      base::BindOnce(&SumoAdblockProxyingURLLoaderFactory::OnVerdict,
                     weak_factory_.GetWeakPtr(), std::move(loader), request_id,
                     options, request, std::move(client), traffic_annotation));
}

void SumoAdblockProxyingURLLoaderFactory::OnVerdict(
    mojo::PendingReceiver<network::mojom::URLLoader> loader,
    int32_t request_id,
    uint32_t options,
    network::ResourceRequest request,
    mojo::PendingRemote<network::mojom::URLLoaderClient> client,
    net::MutableNetworkTrafficAnnotationTag traffic_annotation,
    bool blocked) {
  --pending_;
  if (blocked) {
    // Count it for the tab's Shields button and the agent tools.
    if (web_contents_) {
      SumoShieldsTabHelper::CreateForWebContents(web_contents_.get());
      SumoShieldsTabHelper::FromWebContents(web_contents_.get())
          ->OnRequestBlocked(request.url);
    }
    const base::TimeDelta delay = RepeatDelay(request.url);
    if (delay.is_positive() && held_ < kMaxHeld) {
      // Hold the answer (both pipes stay open, so the page just waits).
      ++held_;
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
          FROM_HERE,
          base::BindOnce(&SumoAdblockProxyingURLLoaderFactory::OnHeldBlock,
                         weak_factory_.GetWeakPtr(), std::move(loader),
                         std::move(client)),
          delay);
      return;
    }
    // Synthesise a blocked completion. Dropping `loader` closes the loader pipe.
    mojo::Remote<network::mojom::URLLoaderClient> client_remote(
        std::move(client));
    client_remote->OnComplete(
        network::URLLoaderCompletionStatus(net::ERR_BLOCKED_BY_CLIENT));
    MaybeDestroySelf();
    return;
  }
  ForwardToTarget(std::move(loader), request_id, options, request,
                  std::move(client), traffic_annotation);
  MaybeDestroySelf();
}

base::TimeDelta SumoAdblockProxyingURLLoaderFactory::RepeatDelay(
    const GURL& url) {
  const base::TimeTicks now = base::TimeTicks::Now();
  if (repeats_.size() >= kMaxRepeatUrls) {
    std::erase_if(repeats_, [&](const auto& entry) {
      return now - entry.second.last > kRepeatQuiet;
    });
    if (repeats_.size() >= kMaxRepeatUrls) {
      repeats_.clear();
    }
  }
  GURL::Replacements strip;
  strip.ClearQuery();
  strip.ClearRef();
  Repeats& repeats = repeats_[url.ReplaceComponents(strip).spec()];
  if (now - repeats.last > kRepeatQuiet) {
    repeats.count = 0;
  }
  repeats.last = now;
  if (++repeats.count <= kFreeRepeats) {
    return base::TimeDelta();
  }
  const int doublings = std::min(repeats.count - kFreeRepeats - 1, 16);
  return std::min(kFirstRepeatDelay * (1 << doublings), kMaxRepeatDelay);
}

void SumoAdblockProxyingURLLoaderFactory::OnHeldBlock(
    mojo::PendingReceiver<network::mojom::URLLoader> loader,
    mojo::PendingRemote<network::mojom::URLLoaderClient> client) {
  --held_;
  mojo::Remote<network::mojom::URLLoaderClient> client_remote(
      std::move(client));
  client_remote->OnComplete(
      network::URLLoaderCompletionStatus(net::ERR_BLOCKED_BY_CLIENT));
  MaybeDestroySelf();
}

void SumoAdblockProxyingURLLoaderFactory::ForwardToTarget(
    mojo::PendingReceiver<network::mojom::URLLoader> loader,
    int32_t request_id,
    uint32_t options,
    const network::ResourceRequest& request,
    mojo::PendingRemote<network::mojom::URLLoaderClient> client,
    const net::MutableNetworkTrafficAnnotationTag& traffic_annotation) {
  if (!target_factory_) {
    return;
  }
  target_factory_->CreateLoaderAndStart(std::move(loader), request_id, options,
                                        request, std::move(client),
                                        traffic_annotation);
}

void SumoAdblockProxyingURLLoaderFactory::Clone(
    mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver) {
  proxy_receivers_.Add(this, std::move(receiver));
}

void SumoAdblockProxyingURLLoaderFactory::OnTargetFactoryError() {
  target_factory_.reset();
  proxy_receivers_.Clear();
  MaybeDestroySelf();
}

void SumoAdblockProxyingURLLoaderFactory::OnProxyBindingError() {
  if (proxy_receivers_.empty()) {
    target_factory_.reset();
  }
  MaybeDestroySelf();
}

void SumoAdblockProxyingURLLoaderFactory::MaybeDestroySelf() {
  // Stay alive while a renderer still holds a factory endpoint or a verdict is
  // still being computed for an outstanding request.
  if (!proxy_receivers_.empty() || pending_ > 0 || held_ > 0) {
    return;
  }
  delete this;
}

}  // namespace sumo_shields
