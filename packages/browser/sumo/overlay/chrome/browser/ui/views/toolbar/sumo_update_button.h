// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_UI_VIEWS_TOOLBAR_SUMO_UPDATE_BUTTON_H_
#define CHROME_BROWSER_UI_VIEWS_TOOLBAR_SUMO_UPDATE_BUTTON_H_

#include <optional>

#include "base/memory/raw_ptr.h"
#include "base/scoped_observation.h"
#include "chrome/browser/sumo_update/browser_updater.h"
#include "chrome/browser/ui/views/toolbar/toolbar_button.h"
#include "chrome/browser/upgrade_detector/upgrade_detector.h"
#include "chrome/browser/upgrade_detector/upgrade_observer.h"
#include "ui/base/metadata/metadata_header_macros.h"

class BrowserWindowInterface;

// The update notice beside the app menu, only there when it has something to say:
//   "Update available"   opens the About page, which has "Update now"
//   "Restart to update"  the update is installed; opens the window that asks to restart
// The app menu keeps its plain button, so the menu is always one click away.
class SumoUpdateButton : public ToolbarButton,
                         public sumo_update::BrowserUpdater::Observer,
                         public UpgradeObserver {
  METADATA_HEADER(SumoUpdateButton, ToolbarButton)

 public:
  explicit SumoUpdateButton(BrowserWindowInterface* browser);
  SumoUpdateButton(const SumoUpdateButton&) = delete;
  SumoUpdateButton& operator=(const SumoUpdateButton&) = delete;
  ~SumoUpdateButton() override;

  // ToolbarButton:
  void OnThemeChanged() override;
  std::optional<SkColor> GetHighlightTextColor() const override;
  bool ShouldPaintBorder() const override;
  bool ShouldBlendHighlightColor() const override;

  // sumo_update::BrowserUpdater::Observer:
  void OnBrowserUpdaterChanged() override;

  // UpgradeObserver:
  void OnUpgradeRecommended() override;

 private:
  bool IsReady() const;
  void OnPressed();
  void Update();

  const raw_ptr<BrowserWindowInterface> browser_;
  base::ScopedObservation<sumo_update::BrowserUpdater,
                          sumo_update::BrowserUpdater::Observer>
      updater_observation_{this};
  base::ScopedObservation<UpgradeDetector, UpgradeObserver>
      upgrade_observation_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_TOOLBAR_SUMO_UPDATE_BUTTON_H_
