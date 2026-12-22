/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { LLAMA_KEEP_ALIVE_DEFAULTS } from '@sumo/shared/constants/limits'
import type { LlamaKeepAlive } from '@sumo/shared/schemas/llm'
import { noteKeepWarm } from './llama-held-models'
import { createOpenRouterCompatibleFetch } from './openrouter-fetch'

/**
 * Fetch for the llama.cpp provider (Sumo).
 *
 * A llama.cpp model manager loads a model on demand and, unless the request says
 * otherwise, unloads it as soon as the request finishes. A plain
 * OpenAI-compatible client therefore pays a full cold load on every message
 * and outlives short client timeouts mid-load. This adds the manager's
 * `keep_alive` and `idle_minutes` fields to each JSON body (a value the caller
 * already set wins) and reuses the OpenRouter-style error extraction so
 * its errors reach the user verbatim.
 */
export function createLlamaKeepAliveFetch(
  keepAlive: LlamaKeepAlive = LLAMA_KEEP_ALIVE_DEFAULTS.POLICY,
  idleMinutes: number = LLAMA_KEEP_ALIVE_DEFAULTS.IDLE_MINUTES,
): typeof fetch {
  const inner = createOpenRouterCompatibleFetch()
  return (async (url: RequestInfo | URL, options?: RequestInit) => {
    return inner(
      url,
      withKeepAlive(requestUrl(url), options, keepAlive, idleMinutes),
    )
  }) as typeof fetch
}

function requestUrl(url: RequestInfo | URL): string {
  if (typeof url === 'string') return url
  return url instanceof URL ? url.href : url.url
}

function withKeepAlive(
  url: string,
  options: RequestInit | undefined,
  keepAlive: LlamaKeepAlive,
  idleMinutes: number,
): RequestInit | undefined {
  if (typeof options?.body !== 'string') return options
  let body: unknown
  try {
    body = JSON.parse(options.body)
  } catch {
    return options
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return options
  const fields = body as Record<string, unknown>
  fields.keep_alive ??= keepAlive
  fields.idle_minutes ??= idleMinutes
  // Sumo: "Always loaded" lasts while Sumo runs (released when it closes).
  if (typeof fields.model === 'string') {
    noteKeepWarm(url, fields.model, fields.keep_alive === 'forever')
  }
  return { ...options, body: JSON.stringify(fields) }
}
