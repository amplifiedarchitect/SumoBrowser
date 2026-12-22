/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Centralized timeout configuration.
 */

export const KLAVIS_PROXY_RETRY_BACKOFF_MS = [
  5_000, 10_000, 20_000, 40_000, 60_000,
] as const

export const TIMEOUTS = {
  // Agent/Tool execution
  TOOL_CALL: 120_000,
  // The read a tool adds after its action (a diff, a snapshot). Through the
  // phone link one read is three round trips of 0.5 to 4 s each: at 2 s it was
  // cut, and the result came back without its diff after the wait was already
  // paid. A desktop read is far under a second, so this only bounds a
  // read that hangs.
  TOOL_POST_ACTION: 15_000,
  TAB_GROUP_OP: 10_000,
  // Sumo: long enough for a local runner (llama.cpp, Ollama, LM Studio)
  // to cold-load a model on the first request. Unreachable hosts and bad keys
  // still fail at once; only a reachable server that is loading waits.
  // Sumo (more than 90 s on some GPUs): a large model loading
  // from disk on a slow GPU takes minutes; a llama.cpp model manager itself
  // waits up to 240 s for a model to come up.
  TEST_PROVIDER: 240_000,
  REFINE_PROMPT: 30_000,

  // MCP operations
  MCP_DEFAULT: 5_000,
  MCP_TRANSPORT_PROBE: 5_000,
  MCP_CLIENT_CONNECT: 15_000,

  // CDP connection
  CDP_CONNECT: 10_000,
  CDP_CONNECT_RETRY_DELAY: 1_000,
  CDP_RECONNECT_DELAY: 5_000,
  CDP_KEEPALIVE_INTERVAL: 30_000,
  CDP_KEEPALIVE_TIMEOUT: 10_000,
  CDP_REQUEST_TIMEOUT: 60_000,

  // External API calls
  KLAVIS_FETCH: 30_000,

  // Navigation/DOM
  NAVIGATION: 10_000,
  PAGE_LOAD_WAIT: 30_000,
  PAGE_LOAD_POLL_INTERVAL: 150,
  STABLE_DOM: 3_000,
  FILE_CHOOSER: 3_000,
  DOWNLOAD: 60_000,

  // OAuth
  OAUTH_FLOW_TTL: 300_000,
  OAUTH_TOKEN_EXPIRY_BUFFER: 300_000,
  OAUTH_POLL_INTERVAL: 2_000,
  OAUTH_POLL_TIMEOUT: 300_000,
  OAUTH_REVOKE: 5_000,
  OAUTH_MODELS: 15_000,
  DEVICE_CODE_POLL_SAFETY_MARGIN: 3_000,
} as const

export type TimeoutKey = keyof typeof TIMEOUTS
