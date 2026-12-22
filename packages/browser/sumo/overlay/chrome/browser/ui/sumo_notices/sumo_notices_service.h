// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_UI_SUMO_NOTICES_SUMO_NOTICES_SERVICE_H_
#define CHROME_BROWSER_UI_SUMO_NOTICES_SUMO_NOTICES_SERVICE_H_

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/timer/timer.h"
#include "chrome/browser/sumo_notices/sumo_notices_catalog.h"
#include "url/gurl.h"

class BrowserWindowInterface;
class SkBitmap;

namespace network {
class SimpleURLLoader;
}

namespace sumo_notices {

enum class PopupResult;
class SumoNoticePopup;

// Sumo notifications: reads the catalog (the official feed, signed, every few
// hours; or the test feed of --sumo-notices-url), picks a notice on the device
// and shows it as a small popup at the bottom right of the screen, at most one
// every few days. The popup never takes focus, plays the Windows notification
// sound once, and never shows while anything is full screen, while Sumo is not
// the window in use, in Incognito, Tor or a guest window, or in a browser
// started for automation (the agents' browsers). Nothing is sent: the history
// that keeps each notice to one showing is in Local State.
class SumoNoticesService {
 public:
  static SumoNoticesService* GetInstance();

  SumoNoticesService(const SumoNoticesService&) = delete;
  SumoNoticesService& operator=(const SumoNoticesService&) = delete;

  // Called once the browser has started (ChromeBrowserMainParts). Does
  // nothing outside the official build unless the test feed is given.
  void Start();

 private:
  friend class base::NoDestructor<SumoNoticesService>;

  SumoNoticesService();
  ~SumoNoticesService();

  void FetchCatalog();
  void OnCatalog(std::optional<std::string> body);
  void OnSignature(std::optional<std::string> signature);
  // Reads a catalog already checked; false when it is not a notice list.
  bool UseCatalog(const std::string& body);

  // Every minute (every 2 s with the test feed): shows the picked notice
  // when the moment is right.
  void Tick();
  // Why a notice may not show now, or "" when it may.
  std::string BlockReason(BrowserWindowInterface* browser) const;
  void OnImageDecoded(std::string notice_id,
                      base::WeakPtr<BrowserWindowInterface> browser,
                      const SkBitmap& bitmap);
  void ShowPopup(const Notice& notice,
                 BrowserWindowInterface* browser,
                 const SkBitmap& thumbnail);
  void OnPopupClosed(PopupResult result);
  // While the popup is open: closes it if something goes full screen.
  void WatchPopup();
  void Open(const GURL& url);

  PickContext MakePickContext() const;
  void RecordShown(const std::string& id);

  bool started_ = false;
  bool test_feed_ = false;
  bool decoding_ = false;
  GURL catalog_url_;
  std::string pending_body_;
  std::vector<Notice> catalog_;
  std::string last_block_reason_;

  std::unique_ptr<network::SimpleURLLoader> loader_;
  base::OneShotTimer first_fetch_;
  base::RepeatingTimer fetch_timer_;
  base::RepeatingTimer tick_timer_;
  base::RepeatingTimer watch_timer_;

  bool popup_open_ = false;
  base::WeakPtr<SumoNoticePopup> popup_;
  Notice shown_notice_;
  base::WeakPtr<BrowserWindowInterface> shown_browser_;

  base::WeakPtrFactory<SumoNoticesService> weak_factory_{this};
};

}  // namespace sumo_notices

#endif  // CHROME_BROWSER_UI_SUMO_NOTICES_SUMO_NOTICES_SERVICE_H_
