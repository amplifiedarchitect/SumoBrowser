/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: SumoServe and Strata report the
 * context they hold at /health `max_context`, and it changes when the user
 * loads another model or changes the setting there. A run on a saved SumoServe
 * or Strata provider uses that number, and the saved provider takes it, so
 * Settings shows it too. Any other provider keeps the window it was saved with.
 */
import { LLM_PROVIDERS } from '@sumo/shared/schemas/llm'
import {
  dbProviderStore,
  type ProviderStore,
} from '../../lib/providers/provider-store'
import { strataHealthContext } from '../routes/llama'

export interface LiveContextDeps {
  health?: (origin: string) => Promise<number | undefined>
  store?: Pick<ProviderStore, 'getWithCredentials' | 'upsert'>
}

export async function liveContextWindow(
  config: { provider: string; providerId?: string; baseUrl?: string },
  requested: number | undefined,
  deps: LiveContextDeps = {},
): Promise<number | undefined> {
  if (
    config.provider !== LLM_PROVIDERS.SUMO_RUN &&
    config.provider !== LLM_PROVIDERS.STRATA
  ) {
    return requested
  }
  if (!config.baseUrl) return requested
  const origin = config.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
  const live = await (deps.health ?? strataHealthContext)(origin).catch(
    () => undefined,
  )
  if (!live) return requested
  if (config.providerId) {
    const store = deps.store ?? dbProviderStore
    const row = await store
      .getWithCredentials(config.providerId)
      .catch(() => null)
    if (row && row.contextWindow !== live) {
      const { updatedAt: _updatedAt, kind: _kind, ...rest } = row
      await store.upsert({ ...rest, contextWindow: live }).catch(() => null)
    }
  }
  return live
}
