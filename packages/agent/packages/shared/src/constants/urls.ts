/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

export const MCP_PATH = '/mcp'

/**
 * Sumo: default endpoint for the keyless llama.cpp provider, llama-server's
 * stock OpenAI-compatible API (port 8080). 127.0.0.1, not localhost, so the
 * Windows resolver never tries IPv6 ::1 first.
 */
export const LLAMA_CPP_DEFAULT_BASE_URL = 'http://127.0.0.1:8080/v1'

/**
 * Sumo: default endpoint for the keyless Strata provider (Strata, a MoE
 * inference server: OpenAI-compatible /v1 on 8080 through its launcher).
 */
export const STRATA_DEFAULT_BASE_URL = 'http://127.0.0.1:8080/v1'

/**
 * Sumo: default endpoint for the keyless SumoServe provider (SumoServe is our
 * build of Strata: the same OpenAI-compatible /v1 and controls, on 8790).
 */
export const SUMO_RUN_DEFAULT_BASE_URL = 'http://127.0.0.1:8790/v1'

/** Sumo: the /health `service` name of a Strata server. */
export const STRATA_SERVICE = 'strata'

/** Sumo: the /health `service` name of a SumoServe server. */
export const SUMO_RUN_SERVICE = 'sumo-run'

/**
 * Sumo: both answer Strata's controls (/health, /load, /unload), so the load
 * and unload buttons work for either provider.
 */
export const STRATA_SERVICES: readonly string[] = [
  SUMO_RUN_SERVICE,
  STRATA_SERVICE,
]

export const EXTERNAL_URLS = {
  KLAVIS_PROXY: 'https://llm.browseros.com/klavis',
  OPENAI_API: 'https://api.openai.com/v1',
  OPENAI_ISSUER: 'https://auth.openai.com',
  OPENAI_JWKS: 'https://auth.openai.com/.well-known/jwks.json',
  OPENAI_AUTH: 'https://auth.openai.com/api/accounts/authorize',
  OPENAI_TOKEN: 'https://auth.openai.com/api/accounts/oauth/token',
  OPENAI_REVOKE: 'https://auth.openai.com/api/accounts/oauth/revoke',
  GITHUB_DEVICE_CODE: 'https://github.com/login/device/code',
  GITHUB_OAUTH_TOKEN: 'https://github.com/login/oauth/access_token',
  GITHUB_COPILOT_API: 'https://api.githubcopilot.com',
} as const
