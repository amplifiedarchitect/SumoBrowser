# bos_build

The parts of Sumo's build library that its build uses.
Sumo's own scripts (`sumo/prep.py`, `sumo/scripts/`) run the build; nothing here
is a command of its own.

| Part | Used by |
|---|---|
| `config/copy_resources.yaml`, `steps/resources/string_replaces.py` | `sumo/prep.py`: the resources list and the product strings |
| `products/` (Sumo only), `core/products.py` | `sumo/prep.py`, `sumo/scripts/package-linux.py` |
| `steps/package/linux_packaging/` | `sumo/scripts/package-linux.py`: the AppImage and .deb |
| `release/feeds/` | `sumo/scripts/release/publish_update.py`: the browser appcast |
| `steps/sign/macos.py`, `steps/sign/sparkle.py`, `lib/notarization.py`, `lib/sparkle.py`, `steps/package/macos.py`, `steps/package/merge.py`, `config/gn/flags.macos.*` | the macOS build, when it is made (release plan §8) |
| `core/context.py`, `lib/` | what the parts above import |

Tests: `python3 -m pytest bos_build` from `packages/browser`.
