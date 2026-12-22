# Contributing to Sumo

Thank you for contributing. Sumo has two parts, and most changes affect only one:

| Part | Where | Stack | Setup |
|---|---|---|---|
| **The agent**: side panel and new tab chat, first-run pages, the local agent server, MCP | `packages/agent/` | TypeScript, React, Bun | minutes |
| **The browser**: Chromium patches, Shields, Tor windows, privacy defaults, branding | `packages/browser/` | C++, Python, GN | ~150 GB of disk, hours |

## The agent

Use [Bun](https://bun.sh/docs/installation); npm, yarn and pnpm are refused by `package.json`.

```sh
cd packages/agent
bun install
bun run check     # lint (Biome), typecheck, unused-code check
bun run test      # the unit and integration suites
```

The workspace: `apps/app` (the extension, WXT + React), `apps/app-onboard` (first-run pages), `apps/server`
(the local agent server, Bun) and the packages they import under `packages/`. The server's integration tests
drive a real browser: set `SUMO_BINARY` to a Sumo `chrome.exe` to run them.

## The browser

Sumo builds for **Windows x64**, cross-compiled from Linux under **WSL2** on Windows, with Chromium's clang-cl
and its hermetic Windows toolchain, and for **Linux x64** from the same tree ("Linux" below).

**Requirements:** Windows 10 or 11 x64 with WSL2 (Ubuntu), about 150 GB free on a Linux (ext4) disk for the Chromium
tree and its compile cache (a tree on a Windows drive builds many times slower), 32 GB of RAM or more, and
Visual Studio 2026 Build Tools with the Windows SDK that the target Chromium asks for.

### Layout

`packages/browser/sumo/scripts/sumo-paths.sh` defines the build layout. It reads
`sumo-local.env` in the folder that holds your checkout (the *workspace*), then the environment:

| Variable | Default | Holds |
|---|---|---|
| `SUMO` | the folder that holds the checkout | `logs/`, `build/toolchain/`, `build/run/`, `cache/`, `depot_tools/` |
| `SUMO_BUILD` | `~/sumo-build` (keep it on ext4) | `chromium-src/` (the gclient root), `sccache/`, `brave-core/` |
| `SUMO_RUN_DIR` | `$SUMO/build/run` (keep it on a Windows drive) | runnable copies of each build, which Windows runs |
| `SUMO_OUT_NAME` | `Win<Chromium major>` from the tree | the `out/` directory name |

### First build

1. **depot_tools** in `$SUMO/depot_tools` and a Chromium checkout in `$SUMO_BUILD/chromium-src` with
   `target_os = ["win"]` in `.gclient` ([Chromium: get the code](https://www.chromium.org/developers/how-tos/get-the-code/)).
   Then move it to the Chromium tag Sumo targets:
   `bash packages/browser/sumo/scripts/sync-chromium.sh <tag>`.
2. **The Windows toolchain package**, on Windows, after installing Visual Studio Build Tools and the SDK:
   `python packages\browser\sumo\scripts\windows\package-win-toolchain.py --sdk <version>`. It writes
   `$SUMO\build\toolchain`, which the build unpacks.
3. **sccache**: the release tarball from [mozilla/sccache](https://github.com/mozilla/sccache/releases) at the
   version and path `sumo-paths.sh` names (`$SUMO/cache/downloads/...`); its checksum is pinned there.
4. **Shields vendor source**: brave-core checked out at `$SUMO_BUILD/brave-core`, at the release built on the
   same Chromium major (`packages/browser/sumo/stage-shields.sh`).
5. **Tor**: `bash packages/browser/sumo/scripts/fetch-tor.sh <Tor Browser version>` downloads the Tor Expert
   Bundle from the Tor Project and checks its signature.
6. **The agent**: `bash packages/browser/build_sumo_agent.sh --server` builds the extension and the agent
   server for Windows and stages them for the browser build. The extension is signed into a CRX whose ID the
   browser trusts; without Sumo's key it is signed with a developer key of your own, made on the first run.
7. **Prep** applies Sumo's patches, overlay and staged resources to the Chromium tree:
   `python3 packages/browser/sumo/prep.py --src "$SUMO_BUILD/chromium-src/src"`.
8. **Build**: `bash packages/browser/sumo/scripts/build-windows.sh` (release build of `chrome` and
   `chromedriver`; `SUMO_JOBS` sets the parallel jobs, default 8). It ends with a runnable copy in
   `$SUMO_RUN_DIR/<out dir>`. Re-running resumes.
9. **Test**: `bash packages/browser/sumo/scripts/smoke-test.sh` launches that copy headless and checks the
   version, the agent server, Shields on a real page and per site, YouTube, that no Google host is contacted,
   the DRM notice, that nothing shipped names BrowserOS, and the Tor window. The checks in the same folder also
   run on their own.

### Linux

One tree serves both systems, one at a time. `python3 packages/browser/sumo/prep.py --os linux --src
"$SUMO_BUILD/chromium-src/src"` turns it to Linux, `bash packages/browser/sumo/scripts/build-linux.sh` builds
`out/Linux<Chromium major>`, `smoke-linux.sh` in the same folder tests that build, and `package-linux.py` makes the
.deb and the AppImage.

### Patches and upstream

Changes to Chromium files live as patches in `packages/browser/chromium_patches/` (one patch per Chromium
file) and as Sumo's own files in `packages/browser/sumo/overlay/`. Edit the file in the prepped tree, then
regenerate its patch against pristine Chromium, from `packages/browser`:
`git -C "$SUMO_BUILD/chromium-src/src" diff --full-index HEAD -- <file> > chromium_patches/<file>`.

Sumo follows BrowserOS upstream through `packages/browser/sumo/rename/sync-upstream.sh --merge`, which applies
Sumo's names (`sumo/rename/rules.yaml`, `sumoize.py`) before merging, so only real changes conflict. Never merge
upstream directly: `sumoize.py --check` fails the build on any BrowserOS name a user or an agent would see.

## Pull requests

- **Title in [Conventional Commits](https://www.conventionalcommits.org/) form**, for example
  `fix(shields): count blocked frames`; the commit-msg hook checks it.
- **Describe what changed and why.** Reviewers can see the change in the diff, but not the reason for it.
- **Screenshots** for anything visible.
- Run `bun run check` and `bun run test` for agent changes, and the smoke test for browser changes.

By contributing you agree that your contribution is licensed under the
[GNU Affero General Public License v3.0](LICENSE) or later, like the rest of Sumo.
