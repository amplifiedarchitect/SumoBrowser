/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * LLM config resolution - handles SUMO provider lookup.
 */

import { LLM_PROVIDERS, type LLMConfig } from '@sumo/shared/schemas/llm'
import { logger } from '../../logger'
import { getOAuthTokenManager } from '../oauth'
import { listCopilotModels } from '../oauth/copilot-models'
import { resolveMockLLMConfig, shouldUseMockLLM } from './mock-language-model'
import type { ResolvedLLMConfig } from './types'

const CHATGPT_PROVIDER_DISPLAY_NAME = 'ChatGPT'

/**
 * Provider types whose credentials come from the server, not the request.
 *
 * These take a token from this machine's oauth store, so a request naming one
 * spends something the caller never had to hold. Callers that gate on trust
 * need to know that, and this set has to mirror the branches below exactly,
 * which is why it lives beside them.
 */
export const SERVER_CREDENTIALED_PROVIDERS: ReadonlySet<string> = new Set([
  LLM_PROVIDERS.CHATGPT_PRO,
  LLM_PROVIDERS.GITHUB_COPILOT,
])

export async function resolveLLMConfig(
  config: LLMConfig,
  sumoId?: string,
): Promise<ResolvedLLMConfig> {
  // Ahead of every branch below: with the harness on, nothing has to resolve a
  // credential it does not have.
  if (shouldUseMockLLM()) return resolveMockLLMConfig(config)

  // OAuth providers: resolve token from server-side storage
  if (config.provider === LLM_PROVIDERS.CHATGPT_PRO) {
    return resolveOAuthConfig(config, sumoId, {
      providerId: 'chatgpt-pro',
      displayName: CHATGPT_PROVIDER_DISPLAY_NAME,
      defaultModel: 'gpt-5.5',
      useRefresh: true,
      extraFields: { upstreamProvider: 'openai' },
    })
  }
  if (config.provider === LLM_PROVIDERS.GITHUB_COPILOT) {
    return resolveOAuthConfig(config, sumoId, {
      providerId: 'github-copilot',
      displayName: 'GitHub Copilot',
      defaultModel: startingCopilotModel,
      useRefresh: false,
    })
  }

  // All other providers: passthrough with model validation
  if (!config.model) {
    throw new Error(`model is required for ${config.provider} provider`)
  }
  return config as ResolvedLLMConfig
}

interface OAuthResolveOptions {
  providerId: string
  displayName: string
  defaultModel: string | ((accessToken: string) => Promise<string>)
  useRefresh: boolean
  extraFields?: Record<string, unknown>
}

/** Copilot plans differ: one that works for this account, by GitHub's own list. */
async function startingCopilotModel(accessToken: string): Promise<string> {
  try {
    const [first] = await listCopilotModels(accessToken)
    if (first) return first.id
  } catch (error) {
    logger.warn('GitHub did not list the Copilot models', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
  return 'gpt-5-mini'
}

async function resolveOAuthConfig(
  config: LLMConfig,
  sumoId: string | undefined,
  opts: OAuthResolveOptions,
): Promise<ResolvedLLMConfig> {
  const tokenManager = getOAuthTokenManager()
  if (!tokenManager || !sumoId) {
    throw new Error(
      `Not authenticated with ${opts.displayName}. Sign in again in Settings.`,
    )
  }

  const tokens = opts.useRefresh
    ? await tokenManager.refreshIfExpired(opts.providerId)
    : tokenManager.getTokens(opts.providerId)

  if (!tokens) {
    throw new Error(
      `Not authenticated with ${opts.displayName}. Sign in again in Settings.`,
    )
  }

  const { defaultModel } = opts
  const model =
    config.model ||
    (typeof defaultModel === 'string'
      ? defaultModel
      : await defaultModel(tokens.accessToken))

  return {
    ...config,
    model,
    apiKey: tokens.accessToken,
    ...opts.extraFields,
  }
}
