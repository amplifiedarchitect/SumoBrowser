/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * The SumoLink provider: the assistant model of the computer this one is
 * linked to, whatever that model is. The AI SDK's own gateway protocol carries
 * each call as it is, so nothing a provider needs back (signed reasoning, call
 * ids) is lost on the way. The other end: api/services/link-assistant.ts.
 */
import {
  APICallError,
  type LanguageModelV4,
  type LanguageModelV4Middleware,
} from '@ai-sdk/provider'
import { createGateway, type LanguageModel, wrapLanguageModel } from 'ai'
import { z } from 'zod'

/** What a linked computer is told about the assistant it uses. */
export const LinkAssistantConfigSchema = z.object({
  /** closed: Sumo is not open there; none: it has no model to share. */
  state: z.enum(['ready', 'none', 'closed']),
  model: z.string().optional(),
  contextWindow: z.number().optional(),
  supportsImages: z.boolean().optional(),
})
export type LinkAssistantConfig = z.infer<typeof LinkAssistantConfigSchema>

const CONFIG_TIMEOUT_MS = 20_000

/** Asks the other computer what its assistant runs on now. */
export async function readLinkAssistant(
  baseUrl: string,
): Promise<LinkAssistantConfig> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/config`, {
    signal: AbortSignal.timeout(CONFIG_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(await errorText(res))
  return LinkAssistantConfigSchema.parse(await res.json())
}

/** The text of an error body: {error: "..."} or {error: {message: "..."}}. */
async function errorText(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: string | { message?: string }
  } | null
  const error = body?.error
  const text = typeof error === 'string' ? error : error?.message
  return text || `The other computer returned error ${res.status}`
}

/** Errors as Sumo's other providers raise them, so the chat shows them the same way. */
const linkFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const res = await fetch(input, init)
  if (res.ok) return res
  throw new APICallError({
    message: await errorText(res),
    url: 'SumoLink',
    requestBodyValues: {},
    statusCode: res.status,
  })
}) as typeof fetch

const linkMiddleware: LanguageModelV4Middleware = {
  specificationVersion: 'v4',
  // Files are fetched here, never by the other computer.
  overrideSupportedUrls: () => ({}),
  wrapGenerate: ({ doGenerate }) => unwrapped(doGenerate),
  wrapStream: async ({ doStream }) => {
    const { stream, ...rest } = await unwrapped(doStream)
    return {
      ...rest,
      stream: stream.pipeThrough(
        new TransformStream({
          transform(part, controller) {
            controller.enqueue(
              part.type === 'error'
                ? { type: 'error' as const, error: streamError(part.error) }
                : part,
            )
          },
        }),
      ),
    }
  },
}

/** The gateway client wraps every failure in an error of its own; the cause is ours. */
async function unwrapped<T>(call: () => PromiseLike<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    for (let e: unknown = error; e instanceof Error; e = e.cause) {
      if (APICallError.isInstance(e)) throw e
    }
    throw error
  }
}

/** A failure in the middle of an answer, sent as {message, statusCode}. */
function streamError(error: unknown): unknown {
  const e = error as { message?: unknown; statusCode?: unknown } | null
  if (typeof e?.message !== 'string') return error
  return new APICallError({
    message: e.message,
    url: 'SumoLink',
    requestBodyValues: {},
    statusCode: typeof e.statusCode === 'number' ? e.statusCode : undefined,
  })
}

export function createSumoLinkModel(config: {
  baseUrl?: string
  model: string
}): LanguageModel {
  if (!config.baseUrl) throw new Error('SumoLink provider requires baseUrl')
  const gateway = createGateway({
    baseURL: config.baseUrl.replace(/\/+$/, ''),
    apiKey: 'sumo-link', // SumoLink sets its own; the client insists on one
    fetch: linkFetch,
  })
  return wrapLanguageModel({
    model: gateway(config.model) as LanguageModelV4,
    middleware: linkMiddleware,
  })
}
