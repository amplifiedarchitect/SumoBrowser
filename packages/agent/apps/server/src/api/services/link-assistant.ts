/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This computer's assistant model, for the computers linked to it. SumoLink
 * (packages/link computer.go) passes their model calls here; each runs on the
 * model the assistant here uses, with this computer's credentials and
 * settings. Only the call goes through: a linked computer names no provider,
 * key, address or header, and learns none.
 */
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Message,
} from '@ai-sdk/provider'
import { LLM_PROVIDERS, type LLMConfig } from '@sumo/shared/schemas/llm'
import { wrapLanguageModel } from 'ai'
import { z } from 'zod'
import { TEXT_TOOL_CALL_PROVIDERS } from '../../agent/ai-sdk-agent'
import {
  createLanguageModel,
  serializesReasoningContent,
} from '../../agent/provider-factory'
import { buildAgentReasoningConfig } from '../../agent/reasoning-config'
import { createToolCallNormalizationMiddleware } from '../../agent/tool-call-normalization-middleware'
import type { ResolvedAgentConfig } from '../../agent/types'
import { resolveLLMConfig } from '../../lib/clients/llm/config'
import type { LinkAssistantConfig } from '../../lib/clients/llm/sumo-link-model'
import type { ProviderRow } from '../../lib/db/schema'
import { dbProviderStore } from '../../lib/providers/provider-store'
import { providerRowToLlmConfig } from './chat-provider-config'
import { liveServer } from './live-context'
import { sameModelUrl } from './phone-link'

export interface LinkAssistantStore {
  listLlm(): Promise<{ id: string; type: string; baseUrl?: string | null }[]>
  getWithCredentials(id: string): Promise<ProviderRow | null>
  getDefaultWithCredentials(): Promise<ProviderRow | null>
}

/**
 * The model linked computers use: the server ticked for SumoLink, else the
 * assistant's own. A coding agent (Claude Code) is no model, so then the first
 * model set up here. Null when there is none.
 */
export async function linkAssistantRow(
  tickedUrl: string | undefined,
  store: LinkAssistantStore = dbProviderStore,
): Promise<ProviderRow | null> {
  const usable = (type: string) => type !== LLM_PROVIDERS.SUMO_LINK
  const rows = (await store.listLlm()).filter((row) => usable(row.type))
  const ticked = tickedUrl
    ? rows.find((row) => row.baseUrl && sameModelUrl(row.baseUrl, tickedUrl))
    : undefined
  if (ticked) return store.getWithCredentials(ticked.id)
  const selected = await store.getDefaultWithCredentials()
  if (selected?.kind === 'llm' && usable(selected.type)) return selected
  return rows[0] ? store.getWithCredentials(rows[0].id) : null
}

/** What a linked computer is told of that model. */
export async function describeLinkAssistant(
  row: ProviderRow | null,
): Promise<LinkAssistantConfig> {
  if (!row) return { state: 'none' }
  const live = await liveServer(
    { provider: row.type, providerId: row.id, baseUrl: row.baseUrl ?? '' },
    row.contextWindow ?? undefined,
  )
  return {
    state: 'ready',
    model: live.model ?? row.modelId ?? row.name,
    contextWindow: live.context,
    supportsImages: row.supportsImages ?? true,
  }
}

const FunctionToolSchema = z.looseObject({
  type: z.literal('function'),
  name: z.string(),
})

/** The parts of a call a linked computer sets. Everything else is dropped. */
export const LinkCallSchema = z.object({
  prompt: z.array(z.looseObject({ role: z.string() })).min(1),
  maxOutputTokens: z.number().optional(),
  temperature: z.number().optional(),
  stopSequences: z.array(z.string()).optional(),
  topP: z.number().optional(),
  topK: z.number().optional(),
  presencePenalty: z.number().optional(),
  frequencyPenalty: z.number().optional(),
  seed: z.number().optional(),
  responseFormat: z.looseObject({ type: z.string() }).optional(),
  tools: z.array(z.unknown()).optional(),
  toolChoice: z.looseObject({ type: z.string() }).optional(),
})

type Call = Omit<LanguageModelV4CallOptions, 'abortSignal' | 'headers'>

/** The call as this computer's model takes it. */
export function linkCall(
  body: z.infer<typeof LinkCallSchema>,
  config: ResolvedAgentConfig,
): Call {
  const { tools, ...call } = body
  // A provider's own tools (code runs, hosted search) are not the asker's to start.
  const functions = tools?.filter(
    (tool) => FunctionToolSchema.safeParse(tool).success,
  )
  let prompt = call.prompt as unknown as LanguageModelV4Message[]
  if (serializesReasoningContent(config.provider)) {
    prompt = prompt.map(withoutReasoning)
  }
  return {
    ...call,
    prompt,
    ...(functions?.length ? { tools: functions } : { toolChoice: undefined }),
    ...buildAgentReasoningConfig(config),
  } as Call
}

function withoutReasoning(
  message: LanguageModelV4Message,
): LanguageModelV4Message {
  if (message.role !== 'assistant') return message
  return {
    ...message,
    content: message.content.filter((part) => part.type !== 'reasoning'),
  }
}

/** The row's model, wrapped as the assistant here wraps it. */
export async function linkAssistantModel(
  row: ProviderRow,
  sumoId?: string,
): Promise<{ model: LanguageModelV4; config: ResolvedAgentConfig }> {
  const llm = await resolveLLMConfig(
    providerRowToLlmConfig(row) as LLMConfig,
    sumoId,
  )
  const config: ResolvedAgentConfig = {
    ...llm,
    conversationId: 'sumo-link',
    contextWindowSize: row.contextWindow ?? undefined,
    supportsImages: row.supportsImages ?? true,
    supportsReasoning: true,
  }
  const { model } = await createLanguageModel(config)
  if (typeof model === 'string' || model.specificationVersion !== 'v4') {
    throw new Error('This model cannot be shared over SumoLink')
  }
  return {
    config,
    model: TEXT_TOOL_CALL_PROVIDERS.has(config.provider)
      ? wrapLanguageModel({
          model,
          middleware: createToolCallNormalizationMiddleware(),
        })
      : model,
  }
}
