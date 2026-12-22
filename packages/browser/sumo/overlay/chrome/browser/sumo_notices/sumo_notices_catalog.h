// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_NOTICES_SUMO_NOTICES_CATALOG_H_
#define CHROME_BROWSER_SUMO_NOTICES_SUMO_NOTICES_CATALOG_H_

#include <cstdint>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "base/time/time.h"
#include "base/version.h"
#include "url/gurl.h"

class PrefRegistrySimple;

// Sumo notifications: short notices from Amplified Architect (a new Sumo
// update, a new episode, a new course) shown as a small popup at the bottom
// right of the screen, at most once every few days. The catalog is a public
// JSON file every install downloads alike; the choice of what to show is made
// on the device and nothing about the user is sent. This file holds the parts
// with no UI: prefs, the catalog format and the rules that pick a notice.
namespace sumo_notices {

// Local State prefs (browser-wide: one popup per browser, whatever profile).
inline constexpr char kEnabledPref[] = "sumo.notices.enabled";  // bool, true
inline constexpr char kIntervalDaysPref[] =
    "sumo.notices.interval_days";  // int, 3 (Settings: 3 or 7)
inline constexpr char kHistoryPref[] =
    "sumo.notices.history";  // dict: notice id -> time it was shown
inline constexpr char kLastShownPref[] = "sumo.notices.last_shown";  // time
inline constexpr char kFirstRunPref[] = "sumo.notices.first_run";    // time
// int64: the serial of the newest signed catalog read (ParseCatalogSerial). A
// signed catalog with a lower serial is an old one played back: refused.
inline constexpr char kSerialPref[] = "sumo.notices.serial";

// Test feed: the catalog's URL. A loopback URL (the test pusher,
// sumo/scripts/notices-pusher.py) is read unsigned; any other host must be
// signed by the official key. With it, the catalog is read every few seconds,
// the every-few-days rate and the idle check are skipped (each notice still
// shows once), and it works in a launch with a DevTools port (the smoke test).
// Windows' own full-screen state is skipped too (on the smoke test's invisible
// desktop it always reads busy); a full-screen Sumo window and a window
// covering the monitor still hold a notice back.
inline constexpr char kTestUrlSwitch[] = "sumo-notices-url";

// Settings > Advanced in the agent app, at the Sumo notifications card.
inline constexpr char kSettingPath[] =
    "/app.html#/settings/advanced?highlight=sumo-notifications";

inline constexpr int kDefaultIntervalDays = 3;
inline constexpr size_t kMaxCatalogBytes = 512 * 1024;
inline constexpr size_t kMaxNotices = 50;
inline constexpr size_t kMaxImageBytes = 64 * 1024;
inline constexpr size_t kMaxTitleChars = 80;
inline constexpr size_t kMaxTextChars = 200;
inline constexpr size_t kMaxHistory = 200;
// No notice on the day Sumo is first run.
inline constexpr base::TimeDelta kFirstRunQuiet = base::Days(1);

void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

enum class Kind { kUpdate, kNews, kProduct };

struct Notice {
  Notice();
  Notice(const Notice&);
  Notice& operator=(const Notice&);
  ~Notice();

  std::string id;
  Kind kind = Kind::kNews;
  std::u16string title;
  std::u16string text;
  GURL link;
  // Encoded PNG, JPEG, GIF or WebP bytes from a data: URL (decoded later in
  // the sandboxed image decoder); empty for a text-only notice.
  std::string image;
  std::optional<base::Time> start;
  std::optional<base::Time> end;
  int priority = 0;
  // kUpdate only: the Sumo version it announces; shown only to older Sumo.
  base::Version version;
};

// Parses the catalog. Returns nullopt when the file is not a catalog at all;
// a notice with a bad or missing field is skipped, the rest are kept.
//   {"notices": [{"id": "sumo-155-3", "kind": "update"|"news"|"product",
//     "title": "...", "text": "...", "link": "https://...",
//     "image": "data:image/png;base64,...", "start": "2026-12-11",
//     "end": "2026-12-25T18:00:00Z", "priority": 0, "version": "155..."}]}
std::optional<std::vector<Notice>> ParseCatalog(std::string_view json);

// The catalog's top-level "serial": a whole number the publisher raises with
// every catalog it signs (publish_update.py notices). nullopt when it is
// missing or not a whole number from 1 to 2^53.
std::optional<int64_t> ParseCatalogSerial(std::string_view json);

// "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM[:SS]Z" (UTC).
std::optional<base::Time> ParseUtcTime(std::string_view value);

// True when `signature_b64` is a valid Ed25519 signature of `body` by
// `public_key_b64` (both base64).
bool VerifySignature(std::string_view body,
                     std::string_view signature_b64,
                     std::string_view public_key_b64);

// The base64 Ed25519 keys a remote catalog may be signed with
// (sumo_notices_public_keys in sumo_update/buildflags.gni): the key in use,
// then a spare that takes over if it is ever replaced. They are not the update
// key, so a leaked notices key can never sign an update. Empty outside the
// official build.
std::vector<std::string_view> PublicKeys();

// True when `signature_b64` verifies `body` by one of `public_keys_b64`.
bool VerifySignatureByAny(std::string_view body,
                          std::string_view signature_b64,
                          const std::vector<std::string_view>& public_keys_b64);

struct PickContext {
  PickContext();
  PickContext(const PickContext&);
  ~PickContext();

  base::Time now;
  base::Time first_run;
  std::optional<base::Time> last_shown;
  base::TimeDelta interval = base::Days(kDefaultIntervalDays);
  base::Version current_version;
  std::set<std::string> shown_ids;
  // The test feed: no rate, no first-day quiet. Each notice still shows once.
  bool ignore_pacing = false;
};

// True when the rate allows a notice now (first-day quiet, one per interval).
bool PacingAllows(const PickContext& context);

// The notice to show now, or nullopt: never one already shown, outside its
// dates, or (kUpdate) for a version this Sumo already has; highest priority
// first, then the newest start, then catalog order.
std::optional<size_t> PickNotice(const std::vector<Notice>& notices,
                                 const PickContext& context);

}  // namespace sumo_notices

#endif  // CHROME_BROWSER_SUMO_NOTICES_SUMO_NOTICES_CATALOG_H_
