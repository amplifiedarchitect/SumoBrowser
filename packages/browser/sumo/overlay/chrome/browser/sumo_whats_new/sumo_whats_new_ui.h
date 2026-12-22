// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_WHATS_NEW_SUMO_WHATS_NEW_UI_H_
#define CHROME_BROWSER_SUMO_WHATS_NEW_SUMO_WHATS_NEW_UI_H_

#include "content/public/browser/web_ui_controller.h"
#include "content/public/browser/webui_config.h"

namespace sumo_whats_new {

class SumoWhatsNewUI;

// chrome://whats-new (shown as sumo://whats-new) is Sumo's own page, in place
// of Chromium's, which loads Google's What's New from www.google.com.
class SumoWhatsNewUIConfig
    : public content::DefaultWebUIConfig<SumoWhatsNewUI> {
 public:
  SumoWhatsNewUIConfig();
};

// A static page built into the browser from the release notes
// (notes/<version>.md, generate_page.py). It loads nothing from anywhere.
class SumoWhatsNewUI : public content::WebUIController {
 public:
  explicit SumoWhatsNewUI(content::WebUI* web_ui);
  SumoWhatsNewUI(const SumoWhatsNewUI&) = delete;
  SumoWhatsNewUI& operator=(const SumoWhatsNewUI&) = delete;
  ~SumoWhatsNewUI() override;

 private:
  WEB_UI_CONTROLLER_TYPE_DECL();
};

}  // namespace sumo_whats_new

#endif  // CHROME_BROWSER_SUMO_WHATS_NEW_SUMO_WHATS_NEW_UI_H_
