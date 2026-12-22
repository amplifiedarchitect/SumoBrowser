// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_SHIELDS_DEFAULT_FILTER_LIST_H_
#define CHROME_BROWSER_SUMO_SHIELDS_DEFAULT_FILTER_LIST_H_

#include <string>

namespace sumo_shields {

// Returns the built-in starter filter list (EasyList/uBO syntax). This is a
// compact bootstrap set that blocks the most common ad/tracker endpoints out of
// the box. The full EasyList/EasyPrivacy corpus is layered on top at runtime by
// AdblockService from `sumo_filters.txt` shipped next to the executable; this
// embedded list is the guaranteed fallback when that file is absent.
const std::string& GetDefaultFilterList();

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_DEFAULT_FILTER_LIST_H_
