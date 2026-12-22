/* Copyright (c) 2022 The Brave Authors. All rights reserved.
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_SUMO_SUMO_FONT_ALLOWLIST_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_SUMO_SUMO_FONT_ALLOWLIST_H_

#include <string>
#include <string_view>

#include "base/containers/span.h"
#include "third_party/blink/renderer/platform/wtf/text/atomic_string.h"
#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"

namespace blink::sumo_farbling {

bool AllowFontByFamilyName(const AtomicString& family_name,
                                        String default_language);

bool IsFontAllowedForFarbling(
    const AtomicString& family_name);

// Public for testing but other callers should call
// AllowFontByFamilyName instead.
base::span<const std::string_view>
GetAdditionalFontWhitelistByLocale(String locale_language);

// Testing-only functions

size_t GetFontWhitelistSizeForTesting();

void SetSimulateEmptyFontWhitelistForTesting(bool enable);

}  // namespace blink::sumo_farbling

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_SUMO_SUMO_FONT_ALLOWLIST_H_
