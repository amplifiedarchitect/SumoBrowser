// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_whats_new/sumo_whats_new_ui.h"

#include <string>

#include "base/functional/bind.h"
#include "base/memory/ref_counted_memory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_whats_new/sumo_whats_new_page.h"
#include "chrome/common/webui_url_constants.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "content/public/common/url_constants.h"
#include "services/network/public/mojom/content_security_policy.mojom.h"

namespace sumo_whats_new {

namespace {

bool HandlesEveryPath(const std::string&) {
  return true;
}

void ServePage(const std::string&,
               content::WebUIDataSource::GotDataCallback callback) {
  std::move(callback).Run(
      base::MakeRefCounted<base::RefCountedString>(std::string(kPage)));
}

}  // namespace

SumoWhatsNewUIConfig::SumoWhatsNewUIConfig()
    : DefaultWebUIConfig(content::kChromeUIScheme,
                         chrome::kChromeUIWhatsNewHost) {}

SumoWhatsNewUI::SumoWhatsNewUI(content::WebUI* web_ui)
    : content::WebUIController(web_ui) {
  content::WebUIDataSource* source = content::WebUIDataSource::CreateAndAdd(
      Profile::FromWebUI(web_ui), chrome::kChromeUIWhatsNewHost);
  source->SetRequestFilter(base::BindRepeating(&HandlesEveryPath),
                           base::BindRepeating(&ServePage));
  // No script, no request: the page is its own inline styles and text.
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::DefaultSrc, "default-src 'none';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ScriptSrc, "script-src 'none';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::StyleSrc,
      "style-src 'unsafe-inline';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ImgSrc, "img-src data:;");
}

SumoWhatsNewUI::~SumoWhatsNewUI() = default;

WEB_UI_CONTROLLER_TYPE_IMPL(SumoWhatsNewUI)

}  // namespace sumo_whats_new
