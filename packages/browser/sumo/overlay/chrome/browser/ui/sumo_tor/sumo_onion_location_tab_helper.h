// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_UI_SUMO_TOR_SUMO_ONION_LOCATION_TAB_HELPER_H_
#define CHROME_BROWSER_UI_SUMO_TOR_SUMO_ONION_LOCATION_TAB_HELPER_H_

#include <string_view>

#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "base/values.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "url/gurl.h"

namespace content {
class NavigationHandle;
class RenderFrameHost;
class WebContents;
}  // namespace content

namespace sumo_tor {

// Onion-Location (Tor Browser's convention, Brave has it too): an https page
// says where the same site is as an onion service, by the `Onion-Location`
// response header or `<meta http-equiv="onion-location" content="...">`. The
// address bar then shows "Open in Tor" (SumoOnionLocationButton): in a regular
// or Incognito window it opens the .onion in a Tor window, in a Tor window it
// takes the tab there. Created for every tab at its first navigation
// (SumoOnionNavigationThrottle::MaybeCreateAndAdd).
class SumoOnionLocationTabHelper
    : public content::WebContentsObserver,
      public content::WebContentsUserData<SumoOnionLocationTabHelper> {
 public:
  class Observer : public base::CheckedObserver {
   public:
    virtual void OnOnionLocationChanged() = 0;
    // The tab is closing: stop observing.
    virtual void OnOnionLocationTabHelperDestroying() = 0;
  };

  SumoOnionLocationTabHelper(const SumoOnionLocationTabHelper&) = delete;
  SumoOnionLocationTabHelper& operator=(const SumoOnionLocationTabHelper&) =
      delete;
  ~SumoOnionLocationTabHelper() override;

  // The page's .onion address; empty when it names none (or not validly).
  const GURL& onion_url() const { return onion_url_; }

  // What the button does. `done` gets the tab that loads the .onion (null when
  // Tor could not start or there is no address).
  void Open(base::OnceCallback<void(content::WebContents*)> done =
                base::NullCallback());

  void AddObserver(Observer* observer);
  void RemoveObserver(Observer* observer);

  // The .onion address `value` names for `page`, or an empty URL: only an
  // https page that is not itself an onion service may name one, and only an
  // http(s) .onion address.
  static GURL ValidOnionLocation(const GURL& page, std::string_view value);

 private:
  friend class content::WebContentsUserData<SumoOnionLocationTabHelper>;
  explicit SumoOnionLocationTabHelper(content::WebContents* contents);

  // content::WebContentsObserver:
  void DidFinishNavigation(content::NavigationHandle* handle) override;
  void DOMContentLoaded(content::RenderFrameHost* frame) override;

  void OnMetaRead(int document, base::Value value);
  void Set(GURL onion_url);

  GURL page_url_;
  GURL onion_url_;
  int document_ = 0;  // counts main-frame documents (drops late meta reads)
  base::ObserverList<Observer> observers_;
  base::WeakPtrFactory<SumoOnionLocationTabHelper> weak_factory_{this};

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

}  // namespace sumo_tor

#endif  // CHROME_BROWSER_UI_SUMO_TOR_SUMO_ONION_LOCATION_TAB_HELPER_H_
