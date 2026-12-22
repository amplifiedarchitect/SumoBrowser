// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A minimal, block-only proxying URLLoaderFactory for Sumo Shields. It is
// inserted into the URLLoaderFactory chain (browser process) for document
// subresource and navigation requests. For each request it asks the
// AdblockService for a verdict and either forwards the request unchanged to the
// real factory or completes it with net::ERR_BLOCKED_BY_CLIENT. Unlike Brave's
// full proxy it does not intercept the response stream, rewrite headers, follow
// redirects, or serve stub bodies -- it only blocks or passes through, which
// keeps the network hot path tiny.

#ifndef CHROME_BROWSER_SUMO_SHIELDS_SUMO_ADBLOCK_PROXYING_URL_LOADER_FACTORY_H_
#define CHROME_BROWSER_SUMO_SHIELDS_SUMO_ADBLOCK_PROXYING_URL_LOADER_FACTORY_H_

#include <map>
#include <string>

#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "chrome/browser/sumo_shields/adblock_service.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver_set.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/mojom/url_loader.mojom.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace content {
class BrowserContext;
class RenderFrameHost;
class WebContents;
}  // namespace content

namespace net {
class IsolationInfo;
}

namespace network {
class URLLoaderFactoryBuilder;
}

namespace sumo_shields {

class SumoAdblockProxyingURLLoaderFactory
    : public network::mojom::URLLoaderFactory {
 public:
  SumoAdblockProxyingURLLoaderFactory(
      const SumoAdblockProxyingURLLoaderFactory&) = delete;
  SumoAdblockProxyingURLLoaderFactory& operator=(
      const SumoAdblockProxyingURLLoaderFactory&) = delete;

  // Installs the proxy into `factory_builder` unless Shields are off
  // everywhere for `browser_context` or the factory only loads top-level
  // documents. Whether Shields are on is decided per request from the page's
  // top-level host (per-site settings). `isolation_info` is the factory's (set
  // for document subresource factories): its top-frame origin is that host.
  // Must be called on the UI thread. The created object owns its own lifetime
  // (deletes itself once all its mojo endpoints disconnect and no verdict is
  // pending).
  static void MaybeProxyRequest(
      content::RenderFrameHost* frame,
      content::BrowserContext* browser_context,
      bool is_navigation,
      const url::Origin& request_initiator,
      const net::IsolationInfo& isolation_info,
      network::URLLoaderFactoryBuilder& factory_builder);

  // network::mojom::URLLoaderFactory:
  void CreateLoaderAndStart(
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation)
      override;
  void Clone(mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver)
      override;

 private:
  SumoAdblockProxyingURLLoaderFactory(
      base::WeakPtr<AdblockService> service,
      base::WeakPtr<content::WebContents> web_contents,
      std::string source_host,
      std::string top_host,
      mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver,
      mojo::PendingRemote<network::mojom::URLLoaderFactory> target);
  ~SumoAdblockProxyingURLLoaderFactory() override;

  void OnVerdict(
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      int32_t request_id,
      uint32_t options,
      network::ResourceRequest request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      net::MutableNetworkTrafficAnnotationTag traffic_annotation,
      bool blocked);

  // A page can retry a blocked request the moment it fails (an ad
  // config on a news site: ~1,500 times a second, a browser core and two
  // renderer cores for as long as the tab is open). The first
  // kFreeRepeats blocks of one URL answer at once; each further block of it
  // is answered after a delay that doubles up to kMaxRepeatDelay, until the
  // URL has been quiet for kRepeatQuiet. Returns the delay for this block.
  base::TimeDelta RepeatDelay(const GURL& url);
  void OnHeldBlock(
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client);

  // The top-level host of the page `request` belongs to.
  std::string TopHostFor(const network::ResourceRequest& request,
                         const std::string& source_host) const;

  void ForwardToTarget(
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation);

  void OnTargetFactoryError();
  void OnProxyBindingError();
  void MaybeDestroySelf();

  base::WeakPtr<AdblockService> service_;
  // The tab whose page made the requests; blocks are counted there.
  base::WeakPtr<content::WebContents> web_contents_;
  // Host of the outermost main frame's committed document when the factory was
  // made, used for first-party/third-party checks.
  const std::string source_host_;
  // Top-level host from the factory's IsolationInfo; empty for navigation
  // factories (their requests carry it in trusted_params).
  const std::string top_host_;

  mojo::ReceiverSet<network::mojom::URLLoaderFactory> proxy_receivers_;
  mojo::Remote<network::mojom::URLLoaderFactory> target_factory_;

  // Number of verdicts currently in flight, and of blocked answers held by
  // RepeatDelay; the object must outlive them.
  int pending_ = 0;
  int held_ = 0;

  struct Repeats {
    base::TimeTicks last;
    int count = 0;
  };
  // Recent blocks by URL without query or fragment.
  std::map<std::string, Repeats> repeats_;

  base::WeakPtrFactory<SumoAdblockProxyingURLLoaderFactory> weak_factory_{this};
};

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_SUMO_ADBLOCK_PROXYING_URL_LOADER_FACTORY_H_
