// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/sumo_shields_tab_helper.h"

#include <algorithm>

#include "content/public/browser/navigation_handle.h"
#include "url/gurl.h"

namespace sumo_shields {

namespace {
constexpr size_t kMaxHosts = 200;
}  // namespace

SumoShieldsTabHelper::SumoShieldsTabHelper(content::WebContents* web_contents)
    : content::WebContentsObserver(web_contents),
      content::WebContentsUserData<SumoShieldsTabHelper>(*web_contents) {}

SumoShieldsTabHelper::~SumoShieldsTabHelper() {
  for (Observer& observer : observers_) {
    observer.OnShieldsTabHelperDestroying();
  }
}

void SumoShieldsTabHelper::OnRequestBlocked(const GURL& url) {
  ++blocked_count_;
  std::string host(url.host());
  auto it = blocked_hosts_.find(host);
  if (it != blocked_hosts_.end()) {
    ++it->second;
  } else if (blocked_hosts_.size() < kMaxHosts) {
    blocked_hosts_.emplace(std::move(host), 1);
  }
  NotifyObservers();
}

std::vector<std::pair<std::string, int>> SumoShieldsTabHelper::TopBlockedHosts(
    size_t max) const {
  std::vector<std::pair<std::string, int>> hosts(blocked_hosts_.begin(),
                                                 blocked_hosts_.end());
  std::stable_sort(hosts.begin(), hosts.end(), [](const auto& a, const auto& b) {
    return a.second > b.second;
  });
  if (hosts.size() > max) {
    hosts.resize(max);
  }
  return hosts;
}

void SumoShieldsTabHelper::AddObserver(Observer* observer) {
  observers_.AddObserver(observer);
}

void SumoShieldsTabHelper::RemoveObserver(Observer* observer) {
  observers_.RemoveObserver(observer);
}

void SumoShieldsTabHelper::DidFinishNavigation(
    content::NavigationHandle* navigation_handle) {
  if (!navigation_handle->IsInPrimaryMainFrame() ||
      !navigation_handle->HasCommitted() ||
      navigation_handle->IsSameDocument()) {
    return;
  }
  blocked_count_ = 0;
  blocked_hosts_.clear();
  NotifyObservers();
}

void SumoShieldsTabHelper::NotifyObservers() {
  for (Observer& observer : observers_) {
    observer.OnShieldsTabStateChanged();
  }
}

WEB_CONTENTS_USER_DATA_KEY_IMPL(SumoShieldsTabHelper);

}  // namespace sumo_shields
