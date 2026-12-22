# Sumo agent extension

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](../../../../LICENSE)

The built-in extension that provides Sumo's assistant interface: the new tab page, the side panel chat and the
assistant's settings. Built with [WXT](https://wxt.dev) and React.

The extension is the interface only. The [Sumo server](../server/), which runs on the same computer, runs the agent
and its browser tools.

## Directory structure

| Path | Contents |
|---|---|
| `entrypoints/app/` | The full-page app: new tab, chat, scheduled tasks, connected apps and settings |
| `entrypoints/sidepanel/` | The side panel chat |
| `entrypoints/background/` | The service worker |
| `entrypoints/glow.content/` | The glow around a page while the agent works on it |
| `entrypoints/selection.content.ts` | Reports the text selected on a page to the side panel |
| `screens/` | The screens the app and the side panel show |
| `components/`, `hooks/`, `modules/`, `lib/` | Shared interface components and logic |

## Development

Requirements: [Bun](https://bun.sh) and a Sumo build. From `packages/agent`:

```sh
bun install
cp .env.development.example .env.development
bun run start:server     # the local agent server
bun run start:agent      # the extension, with hot reload
```

From this directory:

| Script | Description |
|---|---|
| `bun run dev` | Start the extension with hot reload |
| `bun run build` | Build the production extension into `dist/` |
| `bun run test` | Run the tests |
| `bun run typecheck` | Run the TypeScript type check |
| `bun run lint` | Run Biome |
| `bun run lint:fix` | Apply Biome's fixes |

## Release

`bash packages/browser/build_sumo_agent.sh --server` builds the extension and the agent server, signs the CRX and
stages both for the browser build.
