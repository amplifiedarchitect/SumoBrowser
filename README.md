<p align="center">
  <img src="packages/agent/apps/app/public/icon/128.png" width="128" alt="Sumo">
</p>

<h1 align="center">Sumo</h1>

<p align="center"><b>Your AI drives. Prying eyes out!</b></p>

<p align="center">
  A free, open-source Chromium browser that's privacy-centered,<br>
  with an advanced built-in agentic structure.<br>
  For Windows, Linux and Android.
</p>

<p align="center">
  <a href="https://github.com/amplifiedarchitect/SumoBrowser/releases/latest"><img src="https://img.shields.io/github/v/release/amplifiedarchitect/SumoBrowser?label=release" alt="Newest release"></a>
  <a href="https://github.com/amplifiedarchitect/SumoBrowser/releases"><img src="https://img.shields.io/github/downloads/amplifiedarchitect/SumoBrowser/total" alt="Downloads"></a>
  <a href="https://github.com/amplifiedarchitect/SumoBrowser/stargazers"><img src="https://img.shields.io/github/stars/amplifiedarchitect/SumoBrowser" alt="Stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
</p>

<p align="center">
  <a href="https://amplifiedarchitect.com/sumo/#download"><b>Download Sumo</b></a>
</p>

## Features

- **SumoLink: your home AI, in your pocket.** Scan one QR code and use your PC's assistant from anywhere. No
  account, and no data on our servers. Off until you turn it on.
- **An assistant that acts on web pages.** It reads, compares, clicks and fills in forms. With a local model, your
  chats stay on your PC.
- **Shields.** Ads and trackers are blocked by the browser itself, YouTube ads included. No extension needed.
- **Tor in one click.** Every site in a Tor window gets its own route, and .onion sites open right in Sumo.
- **Connect your own agents.** Any MCP agent connects with one address from Settings.
- **No Google services by default.** A fresh profile contacts no Google host.

## Repository layout

| Path | Description |
|---|---|
| `packages/browser/` | The browser: Chromium patches, Sumo's own Chromium code (`sumo/overlay/`), build and prep scripts (`sumo/`, `sumo/scripts/`) |
| `packages/agent/` | The agent: the extension (`apps/app`), the first-run pages (`apps/app-onboard`), the local agent server (`apps/server`) and their packages |
| `packages/link/` | SumoLink: the helper that connects the phone and the PC, in Go |

Building and testing: [CONTRIBUTING.md](CONTRIBUTING.md). Reporting a vulnerability: [SECURITY.md](SECURITY.md).

## License and credits

Sumo is free software under the [GNU Affero General Public License v3.0](LICENSE) or later.

Sumo is based on [BrowserOS](https://github.com/browseros-ai/BrowserOS) (© Felafax, Inc., AGPL-3.0), upstream
commit `86d302c2e29a`, and builds on [Chromium](https://www.chromium.org/) and patches from
[ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium). Shields uses Brave's
[adblock-rust](https://github.com/brave/adblock-rust); Tor windows use [Tor](https://www.torproject.org/). Every
component keeps its own license: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

© 2026 Amplified Architect
