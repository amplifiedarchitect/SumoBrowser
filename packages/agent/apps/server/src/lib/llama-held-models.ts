/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: Keep warm "Always loaded" keeps a model loaded only while Sumo runs.
 * Each request sent with it notes the server and model here; when the agent
 * server stops (Sumo closes), each noted model that the server still reports
 * loaded is unloaded. Nothing is asked of any server before that moment.
 */

import { unloadLlamaModel } from './llama-unload'
import { logger } from './logger'

const held = new Map<string, Set<string>>()

/** The server a request went to: its URL up to /v1. */
export function llamaOrigin(url: string): string {
  return url.replace(/\/v1(\/.*)?$/, '').replace(/\/+$/, '')
}

/** Notes (always loaded) or forgets (any other choice) a model of a server. */
export function noteKeepWarm(
  url: string,
  model: string,
  alwaysLoaded: boolean,
): void {
  const origin = llamaOrigin(url)
  const models = held.get(origin) ?? new Set<string>()
  if (alwaysLoaded) models.add(model)
  else models.delete(model)
  if (models.size > 0) held.set(origin, models)
  else held.delete(origin)
}

export function heldModels(): Array<{ origin: string; model: string }> {
  return [...held].flatMap(([origin, models]) =>
    [...models].map((model) => ({ origin, model })),
  )
}

export function clearHeldModels(): void {
  held.clear()
}

/** Model ids a /v1/models body reports loaded (a model manager's state). */
export function loadedModelIds(body: unknown): Set<string> {
  const data = (body as { data?: unknown } | null)?.data
  const ids = new Set<string>()
  if (!Array.isArray(data)) return ids
  for (const raw of data) {
    const entry = (raw ?? {}) as Record<string, unknown>
    const status = (entry.status ?? {}) as Record<string, unknown>
    const loaded = entry.loaded === true || status.value === 'loaded'
    if (loaded && typeof entry.id === 'string') ids.add(entry.id)
  }
  return ids
}

async function releaseOrigin(
  origin: string,
  models: Set<string>,
  timeoutMs: number,
): Promise<void> {
  const res = await fetch(`${origin}/v1/models`, {
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) return
  const loaded = loadedModelIds(await res.json())
  for (const model of models) {
    // Only a model the server still holds: never load one to unload it, and
    // never touch a model another app switched the server to.
    if (!loaded.has(model)) continue
    const result = await unloadLlamaModel(origin, model, timeoutMs)
    logger.info('Always loaded model released as Sumo closes', {
      origin,
      model,
      unloaded: result.unloaded,
    })
  }
}

/** Unloads the "Always loaded" models; gives up after `timeoutMs` in all. */
export async function releaseHeldModels(timeoutMs = 3000): Promise<void> {
  if (held.size === 0) return
  const work = Promise.allSettled(
    [...held].map(([origin, models]) =>
      releaseOrigin(origin, models, timeoutMs),
    ),
  )
  await Promise.race([
    work,
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ])
  held.clear()
}
