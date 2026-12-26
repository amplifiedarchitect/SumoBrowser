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
 * The model is read the same way: the server answers with the one it runs now,
 * whichever one the provider was saved with.
 */
import { LLM_PROVIDERS } from '@sumo/shared/schemas/llm'
import { readLinkAssistant } from '../../lib/clients/llm/sumo-link-model'
import {
  dbProviderStore,
  type ProviderStore,
} from '../../lib/providers/provider-store'
import { strataHealth } from '../routes/llama'

export interface LiveServer {
  context?: number
  model?: string
}

export interface LiveContextDeps {
  health?: (origin: string) => Promise<LiveServer>
  store?: Pick<ProviderStore, 'getWithCredentials' | 'upsert'>
  link?: typeof readLinkAssistant
}

export async function liveServer(
  config: { provider: string; providerId?: string; baseUrl?: string },
  requested: number | undefined,
  deps: LiveContextDeps = {},
): Promise<LiveServer> {
  const saved = { context: requested }
  if (config.provider === LLM_PROVIDERS.SUMO_LINK && config.baseUrl) {
    // The other computer may have switched models since the last look.
    const link = await (deps.link ?? readLinkAssistant)(config.baseUrl).catch(
      () => null,
    )
    return {
      context: link?.contextWindow ?? requested,
      model: link?.model,
    }
  }
  if (
    config.provider !== LLM_PROVIDERS.SUMO_RUN &&
    config.provider !== LLM_PROVIDERS.STRATA
  ) {
    return saved
  }
  if (!config.baseUrl) return saved
  const origin = config.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
  const { context: live, model } = await (deps.health ?? strataHealth)(
    origin,
  ).catch((): LiveServer => ({}))
  if (!live) return { ...saved, model }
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
  return { context: live, model }
}
