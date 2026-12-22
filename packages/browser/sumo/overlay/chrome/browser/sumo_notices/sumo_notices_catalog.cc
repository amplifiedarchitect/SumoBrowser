// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_notices/sumo_notices_catalog.h"

#include <algorithm>
#include <cmath>
#include <utility>

#include "base/base64.h"
#include "base/json/json_reader.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/values.h"
#include "components/prefs/pref_registry_simple.h"
#include "third_party/boringssl/src/include/openssl/curve25519.h"

namespace sumo_notices {

namespace {

constexpr std::string_view kImageTypes[] = {"image/png", "image/jpeg",
                                            "image/gif", "image/webp"};

bool IsValidId(std::string_view id) {
  if (id.empty() || id.size() > 64) {
    return false;
  }
  return std::ranges::all_of(id, [](char c) {
    return base::IsAsciiAlphaNumeric(c) || c == '-' || c == '_' || c == '.';
  });
}

// One line of plain text: trimmed, no control characters, at most `max`
// UTF-16 units. Empty when the value is missing or too long.
std::u16string CleanText(const std::string* value, size_t max) {
  if (!value || !base::IsStringUTF8(*value)) {
    return std::u16string();
  }
  std::u16string text = base::UTF8ToUTF16(*value);
  for (char16_t& c : text) {
    if (c < 0x20 || c == 0x7f) {
      c = u' ';
    }
  }
  text = std::u16string(base::TrimWhitespace(text, base::TRIM_ALL));
  return text.size() <= max ? text : std::u16string();
}

// "data:image/png;base64,...." -> the image bytes; nullopt when it is not
// one of the accepted image types or too large.
std::optional<std::string> DecodeImageDataUrl(std::string_view url) {
  constexpr std::string_view kData = "data:";
  constexpr std::string_view kBase64 = ";base64,";
  if (!base::StartsWith(url, kData)) {
    return std::nullopt;
  }
  const size_t comma = url.find(kBase64);
  if (comma == std::string_view::npos) {
    return std::nullopt;
  }
  const std::string_view type = url.substr(kData.size(), comma - kData.size());
  if (std::ranges::find(kImageTypes, type) == std::end(kImageTypes)) {
    return std::nullopt;
  }
  std::string bytes;
  if (!base::Base64Decode(url.substr(comma + kBase64.size()), &bytes) ||
      bytes.empty() || bytes.size() > kMaxImageBytes) {
    return std::nullopt;
  }
  return bytes;
}

std::optional<Notice> ParseNotice(const base::DictValue& dict) {
  Notice notice;
  const std::string* id = dict.FindString("id");
  if (!id || !IsValidId(*id)) {
    return std::nullopt;
  }
  notice.id = *id;

  const std::string* kind = dict.FindString("kind");
  if (!kind || *kind == "news") {
    notice.kind = Kind::kNews;
  } else if (*kind == "update") {
    notice.kind = Kind::kUpdate;
  } else if (*kind == "product") {
    notice.kind = Kind::kProduct;
  } else {
    return std::nullopt;
  }

  notice.title = CleanText(dict.FindString("title"), kMaxTitleChars);
  notice.text = CleanText(dict.FindString("text"), kMaxTextChars);
  if (notice.text.empty() && notice.title.empty()) {
    return std::nullopt;
  }

  const std::string* link = dict.FindString("link");
  if (!link) {
    return std::nullopt;
  }
  notice.link = GURL(*link);
  if (!notice.link.is_valid() || !notice.link.SchemeIsHTTPOrHTTPS()) {
    return std::nullopt;
  }

  if (const std::string* image = dict.FindString("image");
      image && !image->empty()) {
    std::optional<std::string> bytes = DecodeImageDataUrl(*image);
    if (!bytes) {
      return std::nullopt;
    }
    notice.image = std::move(*bytes);
  }

  if (const std::string* start = dict.FindString("start")) {
    notice.start = ParseUtcTime(*start);
    if (!notice.start) {
      return std::nullopt;
    }
  }
  if (const std::string* end = dict.FindString("end")) {
    notice.end = ParseUtcTime(*end);
    if (!notice.end) {
      return std::nullopt;
    }
  }
  notice.priority = dict.FindInt("priority").value_or(0);

  if (notice.kind == Kind::kUpdate) {
    const std::string* version = dict.FindString("version");
    notice.version = base::Version(version ? *version : std::string());
    if (!notice.version.IsValid()) {
      return std::nullopt;
    }
  }
  return notice;
}

bool ReadInt(std::string_view s, size_t pos, size_t len, int* out) {
  if (pos + len > s.size()) {
    return false;
  }
  const std::string_view part = s.substr(pos, len);
  return std::ranges::all_of(part, base::IsAsciiDigit<char>) &&
         base::StringToInt(part, out);
}

}  // namespace

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterBooleanPref(kEnabledPref, true);
  registry->RegisterIntegerPref(kIntervalDaysPref, kDefaultIntervalDays);
  registry->RegisterDictionaryPref(kHistoryPref);
  registry->RegisterTimePref(kLastShownPref, base::Time());
  registry->RegisterTimePref(kFirstRunPref, base::Time());
  registry->RegisterInt64Pref(kSerialPref, 0);
}

Notice::Notice() = default;
Notice::Notice(const Notice&) = default;
Notice& Notice::operator=(const Notice&) = default;
Notice::~Notice() = default;

PickContext::PickContext() = default;
PickContext::PickContext(const PickContext&) = default;
PickContext::~PickContext() = default;

std::optional<std::vector<Notice>> ParseCatalog(std::string_view json) {
  if (json.size() > kMaxCatalogBytes) {
    return std::nullopt;
  }
  std::optional<base::DictValue> root =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  const base::ListValue* list = root ? root->FindList("notices") : nullptr;
  if (!list) {
    return std::nullopt;
  }
  std::vector<Notice> notices;
  std::set<std::string> ids;
  for (const base::Value& item : *list) {
    if (notices.size() == kMaxNotices) {
      break;
    }
    if (!item.is_dict()) {
      continue;
    }
    std::optional<Notice> notice = ParseNotice(item.GetDict());
    // An id names one notice; a repeat is a mistake in the catalog.
    if (notice && ids.insert(notice->id).second) {
      notices.push_back(std::move(*notice));
    }
  }
  return notices;
}

std::optional<int64_t> ParseCatalogSerial(std::string_view json) {
  if (json.size() > kMaxCatalogBytes) {
    return std::nullopt;
  }
  std::optional<base::DictValue> root =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  // JSON numbers are read as doubles past int's range: exact to 2^53.
  const std::optional<double> serial =
      root ? root->FindDouble("serial") : std::nullopt;
  if (!serial || *serial < 1 || *serial > 9007199254740992.0 ||
      std::floor(*serial) != *serial) {
    return std::nullopt;
  }
  return static_cast<int64_t>(*serial);
}

std::optional<base::Time> ParseUtcTime(std::string_view value) {
  base::Time::Exploded e = {};
  if (value.size() < 10 || value[4] != '-' || value[7] != '-' ||
      !ReadInt(value, 0, 4, &e.year) || !ReadInt(value, 5, 2, &e.month) ||
      !ReadInt(value, 8, 2, &e.day_of_month)) {
    return std::nullopt;
  }
  if (value.size() > 10) {
    // THH:MMZ or THH:MM:SSZ
    if ((value.size() != 17 && value.size() != 20) || value[10] != 'T' ||
        value[13] != ':' || value.back() != 'Z' ||
        !ReadInt(value, 11, 2, &e.hour) || !ReadInt(value, 14, 2, &e.minute)) {
      return std::nullopt;
    }
    if (value.size() == 20 &&
        (value[16] != ':' || !ReadInt(value, 17, 2, &e.second))) {
      return std::nullopt;
    }
  }
  base::Time time;
  if (!base::Time::FromUTCExploded(e, &time)) {
    return std::nullopt;
  }
  return time;
}

bool VerifySignature(std::string_view body,
                     std::string_view signature_b64,
                     std::string_view public_key_b64) {
  std::optional<std::vector<uint8_t>> signature =
      base::Base64Decode(signature_b64);
  std::optional<std::vector<uint8_t>> key = base::Base64Decode(public_key_b64);
  if (!signature || signature->size() != 64 || !key || key->size() != 32) {
    return false;
  }
  return ED25519_verify(reinterpret_cast<const uint8_t*>(body.data()),
                        body.size(), signature->data(), key->data()) == 1;
}

std::vector<std::string_view> PublicKeys() {
  return base::SplitStringPiece(SUMO_NOTICES_PUBLIC_KEYS, ",",
                                base::TRIM_WHITESPACE,
                                base::SPLIT_WANT_NONEMPTY);
}

bool VerifySignatureByAny(
    std::string_view body,
    std::string_view signature_b64,
    const std::vector<std::string_view>& public_keys_b64) {
  return std::ranges::any_of(public_keys_b64, [&](std::string_view key) {
    return VerifySignature(body, signature_b64, key);
  });
}

bool PacingAllows(const PickContext& context) {
  if (context.ignore_pacing) {
    return true;
  }
  if (context.first_run.is_null() ||
      context.now - context.first_run < kFirstRunQuiet) {
    return false;
  }
  if (!context.last_shown || context.last_shown->is_null()) {
    return true;
  }
  // A clock set back by more than a day: the stored time is not to be trusted.
  if (*context.last_shown > context.now + base::Days(1)) {
    return true;
  }
  return context.now - *context.last_shown >= context.interval;
}

std::optional<size_t> PickNotice(const std::vector<Notice>& notices,
                                 const PickContext& context) {
  if (!PacingAllows(context)) {
    return std::nullopt;
  }
  std::optional<size_t> best;
  for (size_t i = 0; i < notices.size(); ++i) {
    const Notice& n = notices[i];
    if (context.shown_ids.contains(n.id)) {
      continue;
    }
    if ((n.start && context.now < *n.start) ||
        (n.end && context.now >= *n.end)) {
      continue;
    }
    if (n.kind == Kind::kUpdate &&
        (!context.current_version.IsValid() ||
         context.current_version >= n.version)) {
      continue;
    }
    if (!best) {
      best = i;
      continue;
    }
    const Notice& b = notices[*best];
    const base::Time n_start = n.start.value_or(base::Time());
    const base::Time b_start = b.start.value_or(base::Time());
    if (n.priority > b.priority ||
        (n.priority == b.priority && n_start > b_start)) {
      best = i;
    }
  }
  return best;
}

}  // namespace sumo_notices
