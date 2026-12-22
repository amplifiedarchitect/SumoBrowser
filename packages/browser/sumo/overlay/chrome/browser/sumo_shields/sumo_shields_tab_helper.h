// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Shields blocked on a tab's current page: the count the toolbar button
// shows and the agent tools report. Starts over when the tab's main frame
// commits a new document (not on same-document navigations, like Brave).
// Created on first use: by the network proxy on the first block, or by the
// toolbar button for the active tab. UI thread.

#ifndef CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_TAB_HELPER_H_
#define CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_TAB_HELPER_H_

#include <string>
#include <utility>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"

class GURL;

namespace sumo_shields {

class SumoShieldsTabHelper
    : public content::WebContentsObserver,
      public content::WebContentsUserData<SumoShieldsTabHelper> {
 public:
  class Observer : public base::CheckedObserver {
   public:
    // The blocked count changed, or the tab moved to a new page.
    virtual void OnShieldsTabStateChanged() = 0;
    // The tab is going away; stop observing.
    virtual void OnShieldsTabHelperDestroying() = 0;
  };

  SumoShieldsTabHelper(const SumoShieldsTabHelper&) = delete;
  SumoShieldsTabHelper& operator=(const SumoShieldsTabHelper&) = delete;
  ~SumoShieldsTabHelper() override;

  // Records a request Shields blocked in this tab.
  void OnRequestBlocked(const GURL& url);

  int blocked_count() const { return blocked_count_; }

  // Blocked hosts with how often each was blocked, most first, at most `max`.
  std::vector<std::pair<std::string, int>> TopBlockedHosts(size_t max) const;

  void AddObserver(Observer* observer);
  void RemoveObserver(Observer* observer);

 private:
  friend class content::WebContentsUserData<SumoShieldsTabHelper>;

  explicit SumoShieldsTabHelper(content::WebContents* web_contents);

  // content::WebContentsObserver:
  void DidFinishNavigation(
      content::NavigationHandle* navigation_handle) override;

  void NotifyObservers();

  int blocked_count_ = 0;
  // Per blocked host; stops taking new hosts at kMaxHosts (the count goes on).
  base::flat_map<std::string, int> blocked_hosts_;
  base::ObserverList<Observer> observers_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_TAB_HELPER_H_
