// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The pixel and audio methods follow Brave's brave_session_cache.cc (MPL-2.0,
// https://github.com/brave/brave-core) so a page sees what it sees in Brave's
// standard mode.

#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"

#include <algorithm>
#include <array>

#include "base/numerics/byte_conversions.h"
#include "crypto/hmac.h"
#include "third_party/blink/public/platform/web_content_settings_client.h"
#include "third_party/blink/renderer/core/execution_context/execution_context.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/layout/adjust_for_absolute_zoom.h"
#include "third_party/blink/renderer/core/sumo/sumo_font_allowlist.h"
#include "third_party/blink/renderer/core/workers/worker_or_worklet_global_scope.h"
#include "third_party/blink/renderer/platform/fonts/font_fallback_list.h"
#include "third_party/blink/renderer/platform/language.h"

namespace blink::sumo_farbling {

namespace {

constexpr uint64_t kZero = 0;
constexpr double kMaxUInt64AsDouble = static_cast<double>(UINT64_MAX);

// Brave's linear-feedback shift register: the next pixel to perturb.
inline uint64_t LfsrNext(uint64_t v) {
  return ((v >> 1) | (((v << 62) ^ (v << 61)) & (~(~kZero << 63) << 62)));
}

// splitmix64: a well-mixed number from the seed for one purpose.
uint64_t Mix(uint64_t x) {
  x += 0x9e3779b97f4a7c15ULL;
  x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
  x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
  return x ^ (x >> 31);
}

uint64_t StreamFor(const base::Token& token, Key key) {
  return Mix(token.high() ^ Mix(token.low() ^ static_cast<uint64_t>(key)));
}

WebContentSettingsClient* ClientFor(const ExecutionContext* context) {
  if (!context) {
    return nullptr;
  }
  if (const auto* window = DynamicTo<LocalDOMWindow>(context)) {
    LocalFrame* frame = window->GetFrame();
    if (!frame) {
      return nullptr;
    }
    // The local root carries the seed: frames created by script in the same
    // process (about:blank, srcdoc) have no document start of their own
    // before a page can draw in them. The seed is the same for every frame of
    // a page anyway (it goes by the top-level site).
    return frame->LocalFrameRoot().GetContentSettingsClient();
  }
  if (const auto* scope = DynamicTo<WorkerOrWorkletGlobalScope>(context)) {
    return scope->ContentSettingsClient();
  }
  return nullptr;
}

}  // namespace

base::Token TokenFor(const ExecutionContext* context) {
  WebContentSettingsClient* client = ClientFor(context);
  return client ? client->SumoFarblingToken() : base::Token();
}

void PerturbPixels(const ExecutionContext* context, base::span<uint8_t> rgba) {
  const base::Token token = TokenFor(context);
  if (token.is_zero() || rgba.size() < 4) {
    return;
  }
  const size_t pixel_count = rgba.size() / 4;
  // Where to start, from the seed and the image itself: the same image gives
  // the same result, a changed image another.
  const auto canvas_key = crypto::hmac::SignSha256(token.AsBytes(), rgba);
  uint64_t v = base::U64FromNativeEndian(base::span(canvas_key).first<8u>());
  // Each bit of the 32-byte key decides one colour value's lowest bit.
  for (uint8_t key : canvas_key) {
    uint8_t bit = key;
    for (int j = 0; j < 16; j++) {
      if (j % 8 == 0) {
        bit = key;
      }
      const uint8_t channel = v % 3;  // R, G or B; never alpha
      const size_t index = 4 * (v % pixel_count) + channel;
      rgba[index] = rgba[index] ^ (bit & 0x1);
      bit = bit >> 1;
      v = LfsrNext(v);
    }
  }
}

float AudioFactor(const ExecutionContext* context) {
  const base::Token token = TokenFor(context);
  if (token.is_zero()) {
    return 1.0f;
  }
  return static_cast<float>(0.999 +
                            (token.high() / kMaxUInt64AsDouble) / 1000);
}

void FarbleAudio(const ExecutionContext* context, base::span<float> samples) {
  const float factor = AudioFactor(context);
  if (factor == 1.0f) {
    return;
  }
  for (float& sample : samples) {
    sample *= factor;
  }
}

unsigned HardwareConcurrency(const ExecutionContext* context, unsigned real) {
  constexpr unsigned kMin = 4;
  const base::Token token = TokenFor(context);
  if (token.is_zero() || real <= kMin) {
    return real;
  }
  return kMin + StreamFor(token, Key::kHardwareConcurrency) % (real + 1 - kMin);
}

float DeviceMemory(const ExecutionContext* context, float real) {
  const base::Token token = TokenFor(context);
  if (token.is_zero() || real < 2) {
    return real;
  }
  constexpr std::array<float, 3> kValues = {2, 4, 8};
  size_t allowed = 0;
  while (allowed < kValues.size() && kValues[allowed] <= real) {
    ++allowed;
  }
  return kValues[StreamFor(token, Key::kDeviceMemory) % allowed];
}

void ReduceLanguages(const ExecutionContext* context,
                     Vector<String>& languages) {
  if (languages.size() > 1 && IsOn(context)) {
    languages.Shrink(1);
  }
}

int FarbleInteger(const ExecutionContext* context,
                  Key key,
                  int base,
                  int min_offset,
                  int max_offset) {
  const base::Token token = TokenFor(context);
  if (token.is_zero() || max_offset < min_offset) {
    return base;
  }
  const uint64_t span = static_cast<uint64_t>(max_offset - min_offset) + 1;
  return base + min_offset + static_cast<int>(StreamFor(token, key) % span);
}

int TopViewportWidth(const LocalDOMWindow* window) {
  if (auto* top = DynamicTo<LocalDOMWindow>(window->top())) {
    return top->innerWidth();
  }
  // A cross-site frame: the top window lives in another process. Its size
  // comes with the frame (filled in a little after creation); until then the
  // frame's own width.
  if (LocalFrame* frame = window->GetFrame()) {
    const gfx::Size outermost = frame->GetOutermostMainFrameSize();
    if (!outermost.IsEmpty()) {
      return AdjustForAbsoluteZoom::AdjustInt(outermost.width(),
                                              frame->LayoutZoomFactor());
    }
  }
  return window->innerWidth();
}

int TopViewportHeight(const LocalDOMWindow* window) {
  if (auto* top = DynamicTo<LocalDOMWindow>(window->top())) {
    return top->innerHeight();
  }
  if (LocalFrame* frame = window->GetFrame()) {
    const gfx::Size outermost = frame->GetOutermostMainFrameSize();
    if (!outermost.IsEmpty()) {
      return AdjustForAbsoluteZoom::AdjustInt(outermost.height(),
                                              frame->LayoutZoomFactor());
    }
  }
  return window->innerHeight();
}

int ScreenWidth(const LocalDOMWindow* window) {
  return FarbleInteger(window, Key::kOuterWidth, TopViewportWidth(window), 0,
                       8);
}

int ScreenHeight(const LocalDOMWindow* window) {
  return FarbleInteger(window, Key::kOuterHeight, TopViewportHeight(window), 0,
                       8);
}

bool AllowFontFamily(const ExecutionContext* context,
                     const AtomicString& family_name) {
  const base::Token token = TokenFor(context);
  if (token.is_zero()) {
    return true;
  }
  if (AllowFontByFamilyName(family_name,
                            DefaultLanguage().GetString().DeprecatedSubstring(0, 2))) {
    return true;
  }
  if (!IsFontAllowedForFarbling(family_name)) {
    return false;
  }
  // One in 20 of the well-known optional fonts, a different set per site.
  return Mix(StreamFor(token, Key::kFonts) ^ family_name.Impl()->GetHash()) %
             20 ==
         0;
}

void Init() {
  SetSumoAllowFontFamilyCallback(
      [](const ExecutionContext* context, const AtomicString& family_name) {
        return AllowFontFamily(context, family_name);
      });
}

}  // namespace blink::sumo_farbling
