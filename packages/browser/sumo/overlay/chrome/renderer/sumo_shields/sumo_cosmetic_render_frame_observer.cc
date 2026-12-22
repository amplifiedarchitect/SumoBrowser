// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/renderer/sumo_shields/sumo_cosmetic_render_frame_observer.h"

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/check_op.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/strings/strcat.h"
#include "base/values.h"
#include "components/content_settings/renderer/content_settings_agent_impl.h"
#include "content/public/renderer/render_frame.h"
#include "third_party/blink/public/mojom/script/script_evaluation_params.mojom.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/public/platform/web_isolated_world_info.h"
#include "third_party/blink/public/platform/web_security_origin.h"
#include "third_party/blink/public/web/web_css_origin.h"
#include "third_party/blink/public/web/web_document.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_script_source.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace sumo_shields {

namespace {

// Security origin assigned to the Sumo Shields isolated world (only used for
// XHR attribution / debugging; not a navigable page).
constexpr char kIsolatedWorldOrigin[] = "chrome://sumo_shields";

// Configure the injection isolated world ONCE per process. The crucial part is
// the EMPTY content security policy: it stops the page's CSP from applying to
// DOM operations performed from this world, so the <script> the scriptlet
// harness appends is allowed to execute even on CSP-strict sites like YouTube
// (whose script-src would otherwise block it). Mirrors Brave's cosmetic-filters
// world setup.
void EnsureIsolatedWorldInitialized(int32_t world_id) {
  static std::optional<int32_t> initialized_world_id;
  if (initialized_world_id) {
    DCHECK_EQ(*initialized_world_id, world_id);
    return;
  }
  initialized_world_id = world_id;

  blink::WebIsolatedWorldInfo info;
  info.security_origin =
      blink::WebSecurityOrigin::Create(GURL(kIsolatedWorldOrigin));
  info.content_security_policy = blink::WebString::FromUtf8("");
  blink::SetIsolatedWorldInfo(world_id, info);
}

// Harness executed in the ISOLATED world. It builds the scriptlet source --
// `injected_script` preceded by the `scriptletGlobals` proxy and `deAmpEnabled`
// that the uBO/Brave scriptlet bodies expect in scope -- and appends it as a
// <script> text node, so the scriptlet itself runs in the page's MAIN world
// (where it can mutate page globals like `window.ytInitialPlayerResponse`). The
// <script> is removed immediately after it runs. This mirrors Brave's
// kScriptletInitScript; the `%s` is filled with the JSON-encoded scriptlet JS.
constexpr char kScriptletWrapperPrefix[] =
    R"((function() {
          let text = '(function() {\nconst scriptletGlobals = (() => {\nconst forwardedMapMethods = ["has", "get", "set"];\nconst handler = {\nget(target, prop) { if (forwardedMapMethods.includes(prop)) { return Map.prototype[prop].bind(target) } return target.get(prop); },\nset(target, prop, value) { if (!forwardedMapMethods.includes(prop)) { target.set(prop, value); } }\n};\nreturn new Proxy(new Map(), handler);\n})();\nlet deAmpEnabled = false;\n' + )";

constexpr char kScriptletWrapperSuffix[] =
    R"( + '})()';
          let script;
          try {
            script = document.createElement('script');
            const textNode = document.createTextNode(text);
            script.appendChild(textNode);
            (document.head || document.documentElement).appendChild(script);
          } catch (ex) {
          }
          if (script) {
            if (script.parentNode) {
              script.parentNode.removeChild(script);
            }
            script.textContent = '';
          }
        })();)";

// Dynamic element hiding, run once per document in the ISOLATED world (its
// own globals, so the page can neither see nor break it). It records every
// class and id the document shows, now and later (new elements, changed
// class/id attributes), and `next()` hands the new ones over, at most every
// 100 ms (Brave's fetchNewClassIdRulesThrottlingMs), as a promise the
// renderer awaits: no polling while the page is quiet.
constexpr char kClassIdObserverScript[] =
    R"((() => {
  if (window.__sumoCf) return;
  const s = window.__sumoCf = {
    c: new Set(), i: new Set(), nc: [], ni: [], wake: null, t: 0};
  const add = el => {
    const id = el.id;
    if (typeof id === 'string' && id && !s.i.has(id)) {
      s.i.add(id); s.ni.push(id);
    }
    const cl = el.classList;
    if (cl) for (const c of cl) if (!s.c.has(c)) { s.c.add(c); s.nc.push(c); }
  };
  const scan = root => {
    if (root.nodeType !== 1) return;
    add(root);
    for (const el of root.querySelectorAll('[id],[class]')) add(el);
  };
  const kick = () => {
    if (!s.wake || s.t || (!s.nc.length && !s.ni.length)) return;
    s.t = setTimeout(() => {
      s.t = 0;
      const wake = s.wake;
      s.wake = null;
      wake({classes: s.nc.splice(0, 4000), ids: s.ni.splice(0, 4000)});
    }, 100);
  };
  s.next = () => new Promise(resolve => { s.wake = resolve; kick(); });
  new MutationObserver(records => {
    for (const r of records) {
      if (r.type === 'attributes') add(r.target);
      else for (const n of r.addedNodes) scan(n);
    }
    kick();
  }).observe(document, {childList: true, subtree: true, attributes: true,
                        attributeFilter: ['class', 'id']});
  if (document.documentElement) scan(document.documentElement);
})();)";

constexpr char kClassIdNextScript[] =
    "window.__sumoCf ? window.__sumoCf.next() : null";

std::vector<std::string> StringsFrom(const base::DictValue& dict,
                                     std::string_view key) {
  std::vector<std::string> out;
  if (const base::ListValue* list = dict.FindList(key)) {
    for (const base::Value& item : *list) {
      if (item.is_string() && !item.GetString().empty()) {
        out.push_back(item.GetString());
      }
    }
  }
  return out;
}

}  // namespace

SumoCosmeticRenderFrameObserver::SumoCosmeticRenderFrameObserver(
    content::RenderFrame* render_frame,
    int32_t isolated_world_id)
    : content::RenderFrameObserver(render_frame),
      content::RenderFrameObserverTracker<SumoCosmeticRenderFrameObserver>(
          render_frame),
      isolated_world_id_(isolated_world_id) {
  EnsureIsolatedWorldInitialized(isolated_world_id_);
}

SumoCosmeticRenderFrameObserver::~SumoCosmeticRenderFrameObserver() = default;

void SumoCosmeticRenderFrameObserver::OnDestruct() {
  delete this;
}

bool SumoCosmeticRenderFrameObserver::EnsureRemote() {
  if (!remote_.is_bound()) {
    render_frame()->GetBrowserInterfaceBroker().GetInterface(
        remote_.BindNewPipeAndPassReceiver());
    remote_.reset_on_disconnect();
  }
  return remote_.is_bound();
}

void SumoCosmeticRenderFrameObserver::RunScriptsAtDocumentStart() {
  blink::WebLocalFrame* web_frame = render_frame()->GetWebFrame();
  if (!web_frame || web_frame->IsProvisional()) {
    return;
  }

  const GURL url = web_frame->GetDocument().Url();
  ++document_;
  exceptions_.clear();
  UpdateFarblingToken(url);
  // Only http(s) documents carry adblock rules; skip about:, chrome:, blob:,
  // extension pages, etc. so we never pay the IPC for them.
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
    return;
  }

  if (!EnsureRemote()) {
    return;
  }

  mojom::CosmeticResourcesPtr resources;
  bool sync_ok = remote_->GetCosmeticResources(url.spec(), &resources);
  VLOG(1) << "sumo_shields(renderer): doc-start " << url.spec()
          << " sync_ok=" << sync_ok << " has_resources=" << (bool)resources
          << " injected_bytes="
          << (resources ? resources->injected_script.size() : 0)
          << " hide=" << (resources ? resources->hide_selectors.size() : 0);
  if (!sync_ok || !resources) {
    return;
  }

  if (!resources->injected_script.empty()) {
    InjectScriptlets(resources->injected_script);
  }
  if (!resources->hide_selectors.empty()) {
    InjectHideSelectors(resources->hide_selectors);
  }
  if (!resources->generichide) {
    exceptions_ = std::move(resources->exceptions);
    StartClassIdObserver();
  }
}

void SumoCosmeticRenderFrameObserver::StartClassIdObserver() {
  render_frame()->GetWebFrame()->ExecuteScriptInIsolatedWorld(
      isolated_world_id_,
      blink::WebScriptSource(blink::WebString::FromUtf8(kClassIdObserverScript)),
      blink::BackForwardCacheAware::kAllow);
  PollClassIds(document_);
}

void SumoCosmeticRenderFrameObserver::PollClassIds(uint64_t document) {
  blink::WebLocalFrame* web_frame = render_frame()->GetWebFrame();
  if (document != document_ || !web_frame) {
    return;
  }
  const blink::WebScriptSource source(
      blink::WebString::FromUtf8(kClassIdNextScript));
  web_frame->RequestExecuteScript(
      isolated_world_id_, base::span_from_ref(source),
      blink::mojom::UserActivationOption::kDoNotActivate,
      blink::mojom::EvaluationTiming::kAsynchronous,
      blink::mojom::LoadEventBlockingOption::kDoNotBlock,
      base::BindOnce(&SumoCosmeticRenderFrameObserver::OnClassIds,
                     weak_factory_.GetWeakPtr(), document),
      blink::BackForwardCacheAware::kAllow,
      blink::mojom::WantResultOption::kWantResult,
      blink::mojom::PromiseResultOption::kAwait,
      /*script_injector_id=*/blink::WebString());
}

void SumoCosmeticRenderFrameObserver::OnClassIds(
    uint64_t document,
    std::optional<base::Value> result,
    base::TimeTicks start_time) {
  if (document != document_ || !result || !result->is_dict() ||
      !EnsureRemote()) {
    return;
  }
  remote_->HiddenClassIdSelectors(
      StringsFrom(result->GetDict(), "classes"),
      StringsFrom(result->GetDict(), "ids"), exceptions_,
      base::BindOnce(&SumoCosmeticRenderFrameObserver::OnHiddenSelectors,
                     weak_factory_.GetWeakPtr(), document));
}

void SumoCosmeticRenderFrameObserver::OnHiddenSelectors(
    uint64_t document,
    const std::vector<std::string>& selectors) {
  if (document != document_) {
    return;
  }
  VLOG(1) << "sumo_shields(renderer): dynamic hide " << selectors.size();
  if (!selectors.empty()) {
    InjectHideSelectors(selectors);
  }
  PollClassIds(document);
}

void SumoCosmeticRenderFrameObserver::UpdateFarblingToken(const GURL& url) {
  auto* agent =
      content_settings::ContentSettingsAgentImpl::Get(render_frame());
  if (!agent) {
    return;
  }
  // An http(s) document asks by its URL; about:blank and srcdoc documents by
  // the origin they took from their creator. Every other document (chrome:,
  // file:, extension pages, opaque origins) gets zero: no protection there.
  GURL ask = url;
  if (!ask.SchemeIsHTTPOrHTTPS()) {
    const url::Origin origin =
        render_frame()->GetWebFrame()->GetDocument().GetSecurityOrigin();
    ask = origin.opaque() ? GURL() : origin.GetURL();
  }
  base::Token token;
  if (ask.is_valid() && ask.SchemeIsHTTPOrHTTPS() && EnsureRemote()) {
    if (!remote_->GetFarblingToken(ask.spec(), &token)) {
      token = base::Token();
    }
  }
  agent->SetSumoFarblingToken(token);
}

void SumoCosmeticRenderFrameObserver::InjectScriptlets(
    const std::string& injected_script) {
  // JSON-encode into a JS string literal, then concatenate into the harness so
  // the scriptlet source becomes the body of the injected <script>.
  std::string encoded;
  if (!base::JSONWriter::Write(base::Value(injected_script), &encoded)) {
    return;
  }
  const std::string js =
      base::StrCat({kScriptletWrapperPrefix, encoded, kScriptletWrapperSuffix});

  render_frame()->GetWebFrame()->ExecuteScriptInIsolatedWorld(
      isolated_world_id_,
      blink::WebScriptSource(blink::WebString::FromUtf8(js)),
      blink::BackForwardCacheAware::kAllow);
}

void SumoCosmeticRenderFrameObserver::InjectHideSelectors(
    const std::vector<std::string>& selectors) {
  std::string stylesheet;
  for (const std::string& selector : selectors) {
    if (!selector.empty()) {
      stylesheet += selector + "{display:none !important;}";
    }
  }
  if (stylesheet.empty()) {
    return;
  }
  render_frame()->GetWebFrame()->GetDocument().InsertStyleSheet(
      blink::WebString::FromUtf8(stylesheet), /*key=*/nullptr,
      blink::WebCssOrigin::kUser);
}

}  // namespace sumo_shields
