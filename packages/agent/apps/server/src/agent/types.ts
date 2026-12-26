/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import type { LLMProvider, LlamaKeepAlive } from '@sumo/shared/schemas/llm'

export interface ProviderConfig {
  provider: LLMProvider
  model: string
  apiKey?: string
  baseUrl?: string
  upstreamProvider?: string
  resourceName?: string
  region?: string
  accessKeyId?: string
  secretAccessKey?: string
  sessionToken?: string
}

export interface ResolvedAgentConfig {
  conversationId: string
  provider: LLMProvider
  providerId?: string
  model: string
  /** Sumo: the provider as the person named it in Settings. */
  providerName?: string
  /** Sumo: what a SumoServe or Strata server runs now, when it differs from the saved model. */
  liveModel?: string
  apiKey?: string
  baseUrl?: string
  headers?: Record<string, string>
  upstreamProvider?: string
  resourceName?: string
  region?: string
  accessKeyId?: string
  secretAccessKey?: string
  sessionToken?: string
  reasoningEffort?: string
  reasoningSummary?: string
  contextWindowSize?: number
  userSystemPrompt?: string
  workingDir?: string
  /** Whether the model supports image inputs (vision). Defaults to true. */
  supportsImages?: boolean
  /** Whether the selected model supports reasoning. Gates reasoning provider options. */
  supportsReasoning?: boolean
  /** Chat mode - restricts to read-only tools (no browser automation). Defaults to false. */
  chatMode?: boolean
  /** Scheduled task mode - disables tab grouping. Defaults to false. */
  isScheduledTask?: boolean
  /** Apps the user previously declined to connect via MCP (chose "do it manually"). */
  declinedApps?: string[]
  /** Where the chat session originates from — determines navigation behavior. */
  origin?: 'sidepanel' | 'newtab'
  /** Sumo installation ID for credit-based tracking. */
  sumoId?: string
  /** Sumo: Advanced Settings step budget; clamped to [1, MAX_TURNS]. */
  maxSteps?: number
  /** Sumo: llama.cpp keep-alive policy (Advanced Settings). */
  llamaKeepAlive?: LlamaKeepAlive
  /** Sumo: idle minutes before the model manager unloads (session policy). */
  llamaIdleMinutes?: number
}
