// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_update/sumo_update_config.h"

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/version_info/version_info.h"

namespace sumo_update {

bool UpdatesEnabled() {
#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
  return !PublicKey().empty();
#else
  return false;
#endif
}

std::string_view PublicKey() {
#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
  return SUMO_UPDATE_PUBLIC_KEY;
#else
  return {};
#endif
}

std::string FeedVersion() {
  return base::StrCat({version_info::GetVersionNumber(), ".",
                       base::NumberToString(SUMO_RELEASE_NUMBER)});
}

}  // namespace sumo_update
