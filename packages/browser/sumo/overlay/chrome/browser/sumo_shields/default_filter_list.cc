// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/default_filter_list.h"

#include "base/no_destructor.h"

namespace sumo_shields {

namespace {

// Compact bootstrap blocklist in EasyList/uBO network-filter syntax. Covers the
// dominant third-party ad, analytics and tracking endpoints. Kept intentionally
// small; the comprehensive lists are loaded from disk at runtime.
constexpr char kBootstrapFilters[] =
    R"FILTERS(! Sumo Shields bootstrap list
! Ad serving / exchanges
||doubleclick.net^
||googlesyndication.com^
||googleadservices.com^
||google-analytics.com^
||googletagservices.com^
||googletagmanager.com^
||g.doubleclick.net^
||pagead2.googlesyndication.com^
||adservice.google.com^
||2mdn.net^
||adnxs.com^
||adsrvr.org^
||rubiconproject.com^
||pubmatic.com^
||openx.net^
||criteo.com^
||criteo.net^
||casalemedia.com^
||moatads.com^
||scorecardresearch.com^
||quantserve.com^
||taboola.com^
||outbrain.com^
||amazon-adsystem.com^
||adsystem.com^
||advertising.com^
||yieldmo.com^
||smartadserver.com^
||3lift.com^
||bidswitch.net^
||sharethrough.com^
||teads.tv^
! Analytics / tracking
||hotjar.com^
||mixpanel.com^
||segment.io^
||segment.com^
||fullstory.com^
||mouseflow.com^
||crazyegg.com^
||chartbeat.com^
||chartbeat.net^
||newrelic.com^
||nr-data.net^
||branch.io^
||bugsnag.com^
||optimizely.com^
||amplitude.com^
||snowplowanalytics.com^
! Social trackers
||connect.facebook.net^
||analytics.twitter.com^
||ads-twitter.com^
||bat.bing.com^
! Generic ad path heuristics
/pagead/$script,image
||*/adserver/
)FILTERS";

}  // namespace

const std::string& GetDefaultFilterList() {
  static const base::NoDestructor<std::string> kList(kBootstrapFilters);
  return *kList;
}

}  // namespace sumo_shields
