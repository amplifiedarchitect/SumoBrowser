# Third-party notices

Sumo is released under the GNU Affero General Public License v3.0 (`LICENSE`). It is based on the work below;
each keeps its own license and copyright notices.

| Component | Where | License |
|---|---|---|
| Chromium | the Chromium source tree the build patches | BSD-3-Clause (Chromium's `LICENSE`) |
| BrowserOS | this repository's base | AGPL-3.0 (`LICENSE`) |
| ungoogled-chromium patches | `packages/browser/series_patches/core/` | BSD-3-Clause (`series_patches/core/LICENSE.ungoogled-chromium`) |
| adblock-rust and its C++ bridge (Brave Software) | staged from brave-core at build time by `packages/browser/sumo/stage-shields.sh`; not stored here | MPL-2.0 |
| Tor (`tor.exe`, geoip files) | fetched from dist.torproject.org at build time by `packages/browser/sumo/scripts/fetch-tor.sh`, signature checked; not stored here | BSD-3-Clause; the bundle's license texts (Tor, libevent, OpenSSL, zlib) ship next to `tor.exe` as `LICENSE-*.txt` |
| go-sync (Brave Software), the sync server inside Sumo Link | `packages/link/third_party/gosync/` (changed: SQLite in place of DynamoDB, memory in place of Redis; see its `README.md`) | MPL-2.0 (`packages/link/third_party/gosync/LICENSE`) |
| Go runtime and modules compiled into `sumo-link.exe` (chi, zerolog, uuid, protobuf, modernc.org/sqlite and their dependencies) | fetched by `go` at build time from `packages/link/go.mod` / `go.sum`; not stored here | each its own (mostly BSD-3-Clause and MIT; SQLite is public domain); `packages/browser/build_sumo_link.sh` writes every notice to `THIRD_PARTY_LICENSES.txt`, which ships next to `sumo-link.exe` |
| Bun, inside `sumo_server.exe` (it runs the assistant's server, and ACP agents such as Claude Code and Codex) | `bun build --compile` puts it there at build time (`packages/browser/build_sumo_agent.sh`); not stored here | MIT (Oven) |

## Bundled filter lists

`packages/browser/sumo/overlay/chrome/browser/sumo_shields/filters/` holds filter lists as published. Each
list's header names its source and license; those headers are kept as they are.

| List | Source | License |
|---|---|---|
| EasyList, EasyPrivacy | https://easylist.to/ | GPL-3.0 or CC BY-SA 3.0 (https://easylist.to/pages/licence.html) |
| uBlock filters (all parts) | https://github.com/uBlockOrigin/uAssets | GPL-3.0 (https://github.com/uBlockOrigin/uAssets/blob/master/LICENSE) |
| Brave lists (Brave Specific, Unbreak, Social, SugarCoat, Android-Specific) | https://github.com/brave/adblock-lists | MPL-2.0 |
| Online Malicious URL Blocklist | https://gitlab.com/malware-filter/urlhaus-filter | see https://gitlab.com/malware-filter/urlhaus-filter#license |
