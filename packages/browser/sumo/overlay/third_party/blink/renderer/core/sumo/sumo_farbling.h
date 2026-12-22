// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sumo Shields fingerprinting protection ("farbling", after Brave's standard
// level). A page that reads what makes this computer unique (canvas pixels,
// audio samples, CPU count, memory, languages, screen, installed fonts) gets
// values changed slightly with a seed: the same values all session on one
// site, other values on another site or in the next session, so a reading
// cannot follow the user across sites or sessions. Nothing changes by more
// than the page could notice (one colour bit, audio scaled by < 0.1 %).
//
// The seed is the frame's WebContentSettingsClient::SumoFarblingToken(): the
// browser computes it from the top-level site and a per-session key
// (AdblockService::FarblingTokenFor) and sets it at each document start
// (SumoCosmeticRenderFrameObserver). Zero = off: Shields or the
// fingerprinting switch are off for the site, or the page is not http(s).
// Workers carry their creating frame's seed.

#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_SUMO_SUMO_FARBLING_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_SUMO_SUMO_FARBLING_H_

#include <stdint.h>

#include "base/containers/span.h"
#include "base/token.h"
#include "third_party/blink/renderer/core/core_export.h"
#include "third_party/blink/renderer/platform/wtf/text/atomic_string.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"

namespace blink {

class ExecutionContext;
class LocalDOMWindow;

namespace sumo_farbling {

// What a farbled number is for: each gets its own stream from the seed.
enum class Key : uint64_t {
  kNone = 0,
  kHardwareConcurrency,
  kDeviceMemory,
  kScreenX,
  kScreenY,
  kOuterWidth,
  kOuterHeight,
  kFonts,
};

// The seed for `context`; zero when the protection is off there.
CORE_EXPORT base::Token TokenFor(const ExecutionContext* context);
inline bool IsOn(const ExecutionContext* context) {
  return !TokenFor(context).is_zero();
}

// Canvas read-outs (getImageData, toDataURL, toBlob, convertToBlob): flips the
// lowest bit of up to 512 colour values of `rgba` (4 bytes a pixel), chosen
// from the seed and the image itself, so the same image reads the same within
// a site and session. Brave's PerturbPixels.
CORE_EXPORT void PerturbPixels(const ExecutionContext* context,
                               base::span<uint8_t> rgba);

// Audio: the factor rendered and analysed samples are scaled by, in
// [0.999, 1.0); 1 when off.
CORE_EXPORT float AudioFactor(const ExecutionContext* context);
CORE_EXPORT void FarbleAudio(const ExecutionContext* context,
                             base::span<float> samples);

// navigator.hardwareConcurrency: the real count below 4; else a number from 4
// to the real count.
CORE_EXPORT unsigned HardwareConcurrency(const ExecutionContext* context,
                                         unsigned real);

// navigator.deviceMemory: a value from {2, 4, 8} no higher than the real one
// (the real one below 2).
CORE_EXPORT float DeviceMemory(const ExecutionContext* context, float real);

// navigator.languages: only the first language (Brave's "reduce language").
CORE_EXPORT void ReduceLanguages(const ExecutionContext* context,
                                 Vector<String>& languages);

// `base` plus a fixed offset in [min_offset, max_offset] for `key`.
CORE_EXPORT int FarbleInteger(const ExecutionContext* context,
                              Key key,
                              int base,
                              int min_offset,
                              int max_offset);

// Screen: what window.screen, screenX/Y and outerWidth/Height report when the
// protection is on: the top-level window's inner size (the size of the page,
// not of the monitor or the browser), at the top left of the screen.
CORE_EXPORT int TopViewportWidth(const LocalDOMWindow* window);
CORE_EXPORT int TopViewportHeight(const LocalDOMWindow* window);
// screen.width/height, outerWidth/Height and CSS device-width/height: the top
// viewport plus a fixed 0-8 px for the site.
CORE_EXPORT int ScreenWidth(const LocalDOMWindow* window);
CORE_EXPORT int ScreenHeight(const LocalDOMWindow* window);

// Fonts: the platform's standard fonts and the user's language's always
// load; of the other well-known fonts a page may probe, a seed-chosen 1 in 20
// shows; the rest read as not installed. Generic families always pass.
CORE_EXPORT bool AllowFontFamily(const ExecutionContext* context,
                                 const AtomicString& family_name);

// Registers AllowFontFamily with the platform font code (which cannot see
// core). Called once by CoreInitializer.
CORE_EXPORT void Init();

}  // namespace sumo_farbling
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_SUMO_SUMO_FARBLING_H_
