// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sumo Shields adblock engine: a thin C++ wrapper around Brave's adblock-rust
// cxx FFI. One instance lives on a dedicated background sequence (owned by the
// AdblockService via base::SequenceBound) so the adblock-rust Engine (which is
// !Send/!Sync in single-thread mode) is only ever touched from that sequence.

#ifndef CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_ENGINE_H_
#define CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_ENGINE_H_

#include <stdint.h>

#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/sequence_checker.h"
#include "brave/components/brave_shields/core/common/adblock/rs/src/lib.rs.h"
#include "third_party/rust/cxx/v1/cxx.h"
#include "url/gurl.h"

namespace sumo_shields {

// Result of a single match query, carried back to the network layer.
struct MatchResult {
  bool blocked = false;
};

class AdblockEngine {
 public:
  AdblockEngine();
  AdblockEngine(const AdblockEngine&) = delete;
  AdblockEngine& operator=(const AdblockEngine&) = delete;
  ~AdblockEngine();

  // Builds the engine from the embedded bootstrap list plus, if present, the
  // bundled filter lists staged in `assets_dir` next to the executable:
  //   - sumo_filters.txt    (EasyList + EasyPrivacy network/cosmetic corpus)
  //   - sumo_scriptlets.txt (Brave's curated list carrying the uBO `##+js(...)`
  //                          scriptlet rules, incl. the YouTube ad killers)
  // and then loads the scriptlet resource library (sumo_resources.json) so the
  // engine can resolve cosmetic/scriptlet injections. Reads from disk, so must
  // run on a MayBlock sequence. Returns true if an engine was built.
  // Builds the engine from the bootstrap list and, for each list, the verified
  // copy in `updated_dir` (SumoFilterUpdater) when there is one, else the copy
  // bundled in `assets_dir`. Callable again to rebuild after an update.
  bool Initialize(const base::FilePath& assets_dir,
                  const base::FilePath& updated_dir);

  // Builds (or rebuilds) the underlying engine from a single combined block of
  // filter-list text in EasyList/uBO syntax. Returns true on success.
  bool LoadFromText(const std::string& filter_text);

  // Loads the scriptlet resource library (json-prune/set-constant/etc., the
  // bodies referenced by `##+js(...)` rules) into the engine so that
  // UrlCosmeticResources() can return a resolved `injected_script`. Must be
  // called after the engine is built. `resources_json` is the Brave
  // adblock-resources JSON (a `[{name,aliases,kind,content}, ...]` array).
  void LoadResources(const std::string& resources_json);

  // Returns whether `url` (a subresource requested by a document whose
  // top-level host is `source_host`) should be blocked. `request_type` is the
  // adblock-rust request-type token (see RequestDestinationToAdblockType).
  // Cheap (hash lookups + a few regexes); safe to call synchronously on this
  // engine's sequence.
  // `method` is the HTTP method (adblock-rust 0.13 matches `$method=` rules).
  bool ShouldBlock(const GURL& url,
                   const std::string& source_host,
                   const std::string& request_type,
                   const std::string& method);

  // Returns the JSON-serialized cosmetic/scriptlet resources for `url_spec`
  // (adblock-rust's UrlSpecificResources: `injected_script`, `hide_selectors`,
  // `procedural_actions`, `exceptions`, `generichide`). The `injected_script`
  // field carries the resolved scriptlet JS (e.g. the YouTube ad pruners) and
  // is what the renderer injects into the page's main world. Returns "{}" if
  // the engine has not loaded.
  std::string UrlCosmeticResources(const std::string& url_spec);

  // The generic class/id hiding selectors (`##.ad`, `###banner`) that match
  // `classes` and `ids`, minus `exceptions` (adblock-rust's
  // hidden_class_id_selectors). Empty if the engine has not loaded.
  std::vector<std::string> HiddenClassIdSelectors(
      const std::vector<std::string>& classes,
      const std::vector<std::string>& ids,
      const std::vector<std::string>& exceptions);

  bool is_loaded() const { return loaded_; }

  // Total number of requests this engine has blocked since construction.
  uint64_t blocked_count() const { return blocked_count_; }

 private:
  // adblock-rust requires a domain resolver to be installed process-wide before
  // any engine is used. Installed once, guarded by this flag.
  static bool domain_resolver_installed_;

  rust::Box<adblock::Engine> engine_;
  bool loaded_ = false;
  uint64_t blocked_count_ = 0;

  SEQUENCE_CHECKER(sequence_checker_);
};

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_ENGINE_H_
