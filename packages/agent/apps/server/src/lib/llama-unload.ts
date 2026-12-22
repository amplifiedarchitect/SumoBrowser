/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: unload a model from a local llama.cpp server. A model manager that
 * loads models on demand answers POST /api/unload; a stock llama-server has
 * none, so the fallback is a one-token completion with keep_alive 0. Used by
 * "Unload now" and when Sumo closes with a model kept "Always loaded".
 */

import { logger } from './logger'

export type UnloadResult =
  | { unloaded: true; method: 'api/unload' | 'keep_alive:0' }
  | { unloaded: false; reason: string; failed: boolean }

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export async function unloadLlamaModel(
  origin: string,
  model: string | undefined,
  timeoutMs: number,
): Promise<UnloadResult> {
  try {
    const res = await fetch(`${origin}/api/unload`, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (res.ok) {
      logger.info('llama model unloaded via /api/unload', { origin })
      return { unloaded: true, method: 'api/unload' }
    }
    // 404/405: a stock llama-server, try the completion fallback.
    if (res.status !== 404 && res.status !== 405) {
      return { unloaded: false, reason: `status ${res.status}`, failed: true }
    }
  } catch (error) {
    return {
      unloaded: false,
      reason: errorMessage(error, 'unreachable'),
      failed: true,
    }
  }

  if (!model) {
    return {
      unloaded: false,
      reason: 'no /api/unload endpoint and no model id for the fallback',
      failed: false,
    }
  }
  try {
    await fetch(`${origin}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'unload' }],
        max_tokens: 1,
        keep_alive: 0,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    logger.info('llama model unloaded via keep_alive 0 completion', {
      origin,
      model,
    })
    return { unloaded: true, method: 'keep_alive:0' }
  } catch (error) {
    return {
      unloaded: false,
      reason: errorMessage(error, 'fallback failed'),
      failed: true,
    }
  }
}
