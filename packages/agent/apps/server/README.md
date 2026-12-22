# Sumo server

The local server behind Sumo's assistant. It runs the agent, controls the browser over the Chrome DevTools Protocol
(CDP) and offers the same browser tools to other agents over MCP. It runs on [Bun](https://bun.sh) and uses
[Hono](https://hono.dev) and the [AI SDK](https://ai-sdk.dev).

License: [AGPL-3.0](../../../../LICENSE)

## Architecture

```
Sumo's assistant            MCP clients
       |                         |
     /chat                     /mcp
       |                         |
       +------ Sumo server ------+
                    |
        Chrome DevTools Protocol
                    |
                   Sumo
```

- **Providers:** OpenAI, Anthropic, Google, Azure, Bedrock, OpenRouter, Ollama, LM Studio and any OpenAI-compatible
  endpoint.
- **Context management:** long conversations are compacted automatically when they approach the model's limit.
- **MCP client:** the agent can also use external MCP servers.

## Browser tools

The tools are defined in [`packages/browser-mcp/src/tools/`](../../packages/browser-mcp/src/tools/).

| Category | Tools |
|---|---|
| Pages | `tabs`, `tab_groups`, `windows`, `navigate`, `history` |
| Reading | `snapshot`, `read`, `grep`, `diff`, `screenshot`, `pdf` |
| Interaction | `act`, `wait`, `upload`, `download` |
| Scripting | `evaluate`, `run` |
| Shields and Tor | `sumo_shields_status`, `sumo_shields_set`, `sumo_tor_open`, `sumo_tor_new_circuit` |

## Directory structure

| Path | Contents |
|---|---|
| `src/index.ts`, `src/main.ts` | Entry point and startup |
| `src/api/` | HTTP routes and services |
| `src/agent/` | The agent loop, providers, sessions and context management |
| `src/tools/filesystem/` | The agent's file tools |
| `src/lib/` | Shared utilities |
| `tests/` | Unit and integration tests |

## Development

Requirements: [Bun](https://bun.sh) and a running Sumo build. From `packages/agent`:

```sh
bun install
cp .env.development.example .env.development
bun run start:server
```

`--config <path>` is the server's only startup input: a JSON file with `ports.server`, `ports.cdp`, `ports.proxy`,
`directories.resources`, `directories.execution` and optional `instance.*` details. The browser writes this file
before it starts the server.

Tests, from this directory:

```sh
bun run test:agent           # the agent
bun run test:api             # the HTTP API
bun run test:tools           # the tools
bun run test:integration     # requires a Sumo build (SUMO_BINARY)
```

## Release

The server ships with the browser. `bash packages/browser/build_sumo_agent.sh --server` compiles and stages it.
