# Sumo's browser layer

Sumo is Chromium plus the patches, files and resources in this folder. Licensed under
[AGPL-3.0](../../LICENSE).

How to set up and build it: [CONTRIBUTING.md](../../CONTRIBUTING.md), "The browser".

## Directory structure

| Folder | Contents |
|---|---|
| `chromium_patches/` | One patch per changed Chromium file, laid out like Chromium's own tree. `.features.yaml` lists which feature each belongs to |
| `chromium_files/` | New files copied into Chromium: `products/sumo/`, the branding files |
| `series_patches/` | Patches applied in order, such as the [ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium) privacy patches |
| `resources/` | Icons, the version file `SUMO_VERSION`, the macOS entitlements, and the staged binaries (`binaries/`, not in git) |
| `sumo/` | Sumo's own code: `prep.py` prepares the Chromium tree, `overlay/` holds new Chromium source, `scripts/` builds, packages and tests, `rename/` keeps upstream's names out |
| `bos_build/` | The Python library those scripts use: products, versions, Linux packaging, macOS signing ([README](bos_build/README.md)) |
| `tools/bpatch/` | A Rust command that compares a Chromium checkout with the patches |

`CHROMIUM_VERSION` and `BASE_COMMIT` pin the Chromium release.

## Modifying a Chromium file

1. Edit it in the prepared Chromium tree and build.
2. From `packages/browser`, write its patch again from the tree:
   `git -C <chromium src> diff --full-index HEAD -- <file> > chromium_patches/<file>`
3. A new patch also needs a line in `chromium_patches/.features.yaml`.

New source files go in `sumo/overlay/` instead.
