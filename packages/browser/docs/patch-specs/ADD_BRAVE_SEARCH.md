# Add Brave Search to prepopulated engines — RESOLVED BY UPSTREAM (2026-06-06)

> **STATUS: NO PATCH NEEDED.** Verified against the fetched chromium M146
> tree (`BASE_COMMIT 4d3225104176d`): **Brave Search is already a
> prepopulated engine upstream.** The DMA / search-engine-choice work
> upstreamed it. Do **not** write the patch below — it would be redundant
> and conflict with the upstream entry.

## What's actually in the M146 tree

Chromium moved search-engine data out of `components/search_engines/` into
`//third_party/search_engines_data/resources/definitions/`. In that tree:

- `prepopulated_engines.json` already contains a `"brave"` element
  (`search.brave.com`, with `search_url`/`suggest_url`/`image_url`, its own
  `id`, and `regulatory_extensions`). `prepopulated_engines.h/.cc` are
  **generated** from this JSON at build (the old spec's "edit the .h by hand"
  step is obsolete).
- `regional_settings.json` lists `&brave` in **31 regions, including `US`**
  (where it is the *first* entry in the `search_engines` array).
- Per-country `engines_US[]` C++ arrays are gone; region→engine mapping is
  data-driven via `regional_settings.json` + `components/regional_capabilities/`.

So a cold Sumo install will already show **Brave Search** in
`chrome://settings/searchEngines` with no patch from us.

## Remaining decision: make Brave the DEFAULT?

Upstream lists Brave but Google is still the resolved default in most
regions. Sumo is private-first, so defaulting to Brave Search is on-brand.
Two options:

1. **Verify-then-decide (recommended):** smoke-test the next build — if the
   default-search picker already lands on Brave in `US`, do nothing. If it's
   Google, evaluate forcing the default.
2. **Force default:** set the default prepopulated provider to Brave. This is
   *not* a simple array-index change in M146 — it routes through
   `regional_capabilities` / the search-engine-choice logic. Scope it
   properly before patching; don't hand-hack the default-provider id.

## Interim manual workaround (still valid until first Sumo build ships)

`chrome://settings/searchEngines` → Add → Brave Search /
`https://search.brave.com/search?q=%s` → Make default. Session-persistent.
