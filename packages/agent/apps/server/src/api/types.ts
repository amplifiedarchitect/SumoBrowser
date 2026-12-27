/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { Browser } from '@sumo/browser-core/browser'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import { LLAMA_KEEP_ALIVE_DEFAULTS } from '@sumo/shared/constants/limits'
import {
  AcpAgentTargetSchema,
  SumoAgentTargetSchema,
} from '@sumo/shared/schemas/agent'
import {
  type BrowserContext,
  BrowserContextSchema,
} from '@sumo/shared/schemas/browser-context'
import { LLMConfigSchema, LlamaKeepAliveSchema } from '@sumo/shared/schemas/llm'
import { z } from 'zod'
import type { ServerActivity } from './services/server-activity'

export type { BrowserContext }

export const AgentLLMConfigSchema = LLMConfigSchema.extend({
  model: z.string().min(1, 'Model name is required'),
  upstreamProvider: z.string().optional(),
  // Set when testing an existing provider. Its stored credentials are redacted
  // from the client, so the test route fills blank credential fields from the
  // saved row (matching type) rather than failing on an empty key.
  providerId: z.string().optional(),
})

const PreviousConversationSchema = z
  .union([
    z.array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string(),
      }),
    ),
    z.string(),
  ])
  .optional()
  .transform((value) => {
    if (typeof value !== 'string') return value
    if (!value.trim()) return undefined
    return [{ role: 'user' as const, content: value }]
  })

const ChatInputSchema = z.object({
  conversationId: z.string().uuid(),
  message: z.string().optional().default(''),
  contextWindowSize: z.number().optional(),
  browserContext: BrowserContextSchema.optional(),
  userSystemPrompt: z.string().optional(),
  isScheduledTask: z.boolean().optional().default(false),
  // Sumo: the user pressed Try again on the last turn.
  retry: z.boolean().optional().default(false),
  userWorkingDir: z.string().min(1).optional(),
  supportsImages: z.boolean().optional().default(true),
  supportsReasoning: z.boolean().optional().default(true),
  mode: z.enum(['chat', 'agent']).optional().default('agent'),
  origin: z.enum(['sidepanel', 'newtab']).optional().default('sidepanel'),
  // Sumo: the address of the phone's tab this run starts in (phone-cdp.ts).
  workTab: z.string().max(4000).optional(),
  // Sumo: the chat's Manual / Auto / Social media switch (consent/policy.ts).
  // Only Sumo's own extension may send anything but 'manual' (routes/chat.ts).
  consentMode: z
    .enum(['manual', 'auto', 'social'])
    .optional()
    .default('manual'),
  declinedApps: z.array(z.string()).optional(),
  // Sumo Advanced Settings: max agent steps (clamped server-side) and the
  // llama.cpp keep-alive policy.
  maxSteps: z.number().int().positive().optional(),
  llamaKeepAlive: LlamaKeepAliveSchema.optional(),
  llamaIdleMinutes: z
    .number()
    .int()
    .min(LLAMA_KEEP_ALIVE_DEFAULTS.MIN_IDLE_MINUTES)
    .optional(),
  selectedText: z.string().optional(),
  selectedTextSource: z
    .object({
      url: z.string(),
      title: z.string(),
    })
    .optional(),
  previousConversation: PreviousConversationSchema,
  // Whether this conversation is written to the local database. False for
  // incognito and temporary chats, where the server stays stateless.
  //
  // Defaults to true. It replaces historyMode, whose values were 'local' and
  // 'cloud' and whose default was 'cloud', so a caller that simply omitted it
  // silently got no history at all. That default was safe only while the
  // cloud still held the conversation; there is no cloud now, so the safe
  // default is the one that keeps the data.
  persist: z.boolean().optional(),
  /** @deprecated Superseded by `persist`. Still accepted, since the extension updates independently of the browser binary. */
  historyMode: z.enum(['local', 'cloud']).optional(),
  attachments: z
    .array(
      z.object({
        mediaType: z.string().min(1),
        data: z.string().min(1),
      }),
    )
    .optional(),
})

/**
 * The provider half of a chat request, now optional.
 *
 * The server holds the provider list and which one is selected, so a client
 * only has to name an id, and need not even do that: with nothing given the
 * selected provider is used. Every field stays accepted because the extension
 * updates independently of the browser binary, so a shipped build can be
 * running a client that still sends the whole configuration inline. The server
 * can stop requiring these; it cannot stop accepting them.
 */
const OptionalAgentLLMConfigSchema = LLMConfigSchema.partial().extend({
  model: z.string().min(1).optional(),
  upstreamProvider: z.string().optional(),
})

const SumoChatRequestSchema = OptionalAgentLLMConfigSchema.merge(
  ChatInputSchema,
)
  .extend({
    target: SumoAgentTargetSchema.partial({ providerId: true }).optional(),
  })
  .transform((request) => ({
    ...request,
    target: {
      type: 'sumo' as const,
      providerId:
        request.target?.providerId || request.providerId || request.provider,
    },
  }))

const AcpChatRequestSchema = ChatInputSchema.extend({
  target: AcpAgentTargetSchema,
})

export const ChatRequestSchema = z.union([
  AcpChatRequestSchema,
  SumoChatRequestSchema,
])

export type AcpChatRequest = z.infer<typeof AcpChatRequestSchema>
export type SumoChatRequest = z.infer<typeof SumoChatRequestSchema>

/**
 * A sumo request after its provider has been filled from the stored row.
 *
 * The wire shape leaves the provider optional so a client can send an id alone,
 * or nothing at all. Everything past the route boundary needs it resolved, and
 * this type is what says so rather than an assertion at the call site.
 */
export type HydratedSumoChatRequest = SumoChatRequest & {
  provider: NonNullable<SumoChatRequest['provider']>
  /** Sumo: the stored provider's name, for the assistant's answer about its model. */
  providerName?: string
  target: { type: 'sumo'; providerId: string }
}

/** What the chat service works on: every provider already resolved. */
export type HydratedChatRequest = AcpChatRequest | HydratedSumoChatRequest
export type ChatRequest = z.infer<typeof ChatRequestSchema>

export type Env = {
  Bindings: {
    server: ReturnType<typeof Bun.serve>
  }
}

export interface HttpServerConfig {
  port: number
  host?: string

  version: string
  browser: Browser
  browserSession: BrowserSession

  sumoId?: string
  executionDir: string
  resourcesDir: string
  aiSdkDevtoolsEnabled?: boolean
  activity?: ServerActivity
  onShutdown?: () => void
}
