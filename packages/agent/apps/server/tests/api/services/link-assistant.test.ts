/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { APICallError, type LanguageModelV4 } from '@ai-sdk/provider'
import type { LanguageModel, ModelMessage } from 'ai'
import { streamText, tool } from 'ai'
import { Hono } from 'hono'
import { z } from 'zod'
import { createSumoLinkRoutes } from '../../../src/api/routes/sumo-link'
import {
  LinkCallSchema,
  linkAssistantRow,
  linkCall,
} from '../../../src/api/services/link-assistant'
import { SUMO_APP_ORIGIN } from '../../../src/api/utils/cors'
import {
  createSumoLinkModel,
  readLinkAssistant,
} from '../../../src/lib/clients/llm/sumo-link-model'
import type { ProviderRow } from '../../../src/lib/db/schema'

const row = (over: Partial<ProviderRow>): ProviderRow =>
  ({
    id: 'p1',
    kind: 'llm',
    type: 'anthropic',
    name: 'Claude',
    modelId: 'claude-x',
    contextWindow: 200000,
    supportsImages: true,
    apiKey: 'host-secret-key',
    ...over,
  }) as ProviderRow

const storeOf = (rows: ProviderRow[], selected: ProviderRow | null) => ({
  listLlm: async () => rows.filter((r) => r.kind === 'llm'),
  getWithCredentials: async (id: string) =>
    rows.find((r) => r.id === id) ?? null,
  getDefaultWithCredentials: async () => selected,
})

describe('the model linked computers use', () => {
  const claude = row({})
  const local = row({
    id: 'p2',
    type: 'llama-cpp',
    baseUrl: 'http://127.0.0.1:8080/v1',
  })
  const agent = row({ id: 'a1', kind: 'acp', type: 'claude' })
  const linked = row({ id: 'l1', type: 'sumo-link' })

  it('is the assistant’s own with nothing ticked', async () => {
    const got = await linkAssistantRow(
      undefined,
      storeOf([local, claude], claude),
    )
    expect(got?.id).toBe('p1')
  })
  it('is the server ticked for SumoLink when one is', async () => {
    const got = await linkAssistantRow(
      'http://localhost:8080/v1/',
      storeOf([claude, local], claude),
    )
    expect(got?.id).toBe('p2')
  })
  it('is a model when the assistant is a coding agent', async () => {
    const got = await linkAssistantRow(undefined, storeOf([local], agent))
    expect(got?.id).toBe('p2')
  })
  it('is never another linked computer’s, and none when nothing is set up', async () => {
    expect(
      await linkAssistantRow(undefined, storeOf([linked], linked)),
    ).toBeNull()
    expect(await linkAssistantRow(undefined, storeOf([], null))).toBeNull()
  })
})

describe('a linked computer’s call', () => {
  it('sets no header, provider option or hosted tool', () => {
    const body = LinkCallSchema.parse({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      headers: { authorization: 'mine' },
      providerOptions: { openai: { store: true } },
      tools: [
        { type: 'function', name: 'click', inputSchema: {} },
        {
          type: 'provider',
          id: 'openai.code_interpreter',
          name: 'x',
          args: {},
        },
      ],
    })
    const call = linkCall(body, {
      provider: 'openai-compatible',
      model: 'm',
      conversationId: 'c',
    })
    expect(call).not.toHaveProperty('headers')
    expect(call.providerOptions?.openai).toBeUndefined()
    expect(call.tools?.map((t) => t.name)).toEqual(['click'])
  })
  it('loses old reasoning only for providers that refuse it', () => {
    const body = LinkCallSchema.parse({
      prompt: [
        {
          role: 'assistant',
          content: [
            {
              type: 'reasoning',
              text: 'hm',
              providerOptions: { anthropic: { signature: 's' } },
            },
            { type: 'text', text: 'ok' },
          ],
        },
      ],
    })
    const parts = (provider: 'anthropic' | 'llama-cpp') =>
      linkCall(body, { provider, model: 'm', conversationId: 'c' }).prompt[0]
        .content.length
    expect(parts('anthropic')).toBe(2)
    expect(parts('llama-cpp')).toBe(1)
  })
})

/** Both ends over real HTTP, with SumoLink's part (the origin) in between. */
describe('SumoLink provider, end to end', () => {
  let server: ReturnType<typeof Bun.serve>
  let base = ''
  let current: ProviderRow | null = row({})
  let model: Partial<LanguageModelV4> = {}
  let streams = 0

  beforeAll(() => {
    const app = new Hono().route(
      '/sumo-link',
      createSumoLinkRoutes({
        port: 1,
        activity: {
          beginChatStream: () => void streams++,
          endChatStream: () => void streams--,
        },
        assistantRow: async () => current,
        assistantModel: async () => ({
          model: { specificationVersion: 'v4', ...model } as LanguageModelV4,
          config: { provider: 'anthropic', model: 'm', conversationId: 'c' },
        }),
      }) as unknown as Hono,
    )
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      idleTimeout: 0,
      fetch: (req) => {
        const headers = new Headers(req.headers)
        headers.set('Origin', SUMO_APP_ORIGIN)
        return app.fetch(new Request(req, { headers }), {
          server: { requestIP: () => ({ address: '127.0.0.1', port: 1 }) },
        })
      },
    })
    base = `http://127.0.0.1:${server.port}/sumo-link`
  })
  afterAll(() => server.stop(true))

  const parts = (list: unknown[]) =>
    ({
      stream: new ReadableStream({
        start(c) {
          for (const p of list) c.enqueue(p)
          c.close()
        },
      }),
    }) as never
  const usage = {
    inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 2, text: 2, reasoning: 0 },
  }
  const ask = (
    messages: ModelMessage[],
    tools?: Parameters<typeof streamText>[0]['tools'],
  ) =>
    streamText({
      model: createSumoLinkModel({
        baseUrl: base,
        model: 'm',
      }) as LanguageModel,
      messages,
      tools,
      maxRetries: 0,
      onError: () => undefined,
    })

  const failure = async () => {
    const errors: unknown[] = []
    await streamText({
      model: createSumoLinkModel({ baseUrl: base, model: 'm' }),
      prompt: 'hi',
      maxRetries: 0,
      onError: ({ error }) => void errors.push(error),
    }).consumeStream()
    return errors[0]
  }

  it('says what the assistant runs on, and that there is none', async () => {
    expect(await readLinkAssistant(base)).toEqual({
      state: 'ready',
      model: 'claude-x',
      contextWindow: 200000,
      supportsImages: true,
    })
    current = null
    expect(await readLinkAssistant(base)).toEqual({ state: 'none' })
    const error = await failure()
    current = row({})
    expect(error).toMatchObject({ statusCode: 422 })
    expect(String(error)).toContain('no assistant set up')
  })

  it('streams text, a tool call and signed reasoning, and gives them back', async () => {
    let seen: Parameters<LanguageModelV4['doStream']>[0] | undefined
    model = {
      doStream: async (call) => {
        seen = call
        return parts([
          { type: 'stream-start', warnings: [] },
          { type: 'reasoning-start', id: 'r' },
          { type: 'reasoning-delta', id: 'r', delta: 'think' },
          {
            type: 'reasoning-end',
            id: 'r',
            providerMetadata: { anthropic: { signature: 'sig-1' } },
          },
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'Hello' },
          { type: 'text-end', id: 't' },
          {
            type: 'tool-call',
            toolCallId: 'c1',
            toolName: 'click',
            input: '{"n":1}',
          },
          {
            type: 'finish',
            usage,
            finishReason: { unified: 'tool-calls', raw: 'x' },
          },
        ])
      },
    }
    const tools = {
      click: tool({
        inputSchema: z.object({ n: z.number() }),
        execute: async () => 'clicked',
      }),
    }
    const image = new Uint8Array([137, 80, 78, 71])
    const result = ask(
      [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'hi' },
            { type: 'file', data: image, mediaType: 'image/png' },
          ],
        },
      ],
      tools,
    )
    expect(await result.text).toBe('Hello')
    expect((await result.toolCalls)[0]).toMatchObject({
      toolName: 'click',
      input: { n: 1 },
    })
    expect((await result.usage).inputTokens).toBe(5)
    expect(JSON.stringify(seen?.prompt)).toContain(
      Buffer.from(image).toString('base64'),
    )
    // The next turn carries the signature the provider needs back.
    const history = (await result.response).messages
    await ask([{ role: 'user', content: 'hi' }, ...history], tools).text.catch(
      () => null,
    )
    expect(JSON.stringify(seen?.prompt)).toContain('sig-1')
    expect(streams).toBe(0)
  })

  it('shows a provider’s refusal as the provider gave it', async () => {
    model = {
      doStream: async () => {
        throw new APICallError({
          message: 'Your credit is used up',
          url: 'https://api.example/secret-path',
          requestBodyValues: {},
          statusCode: 429,
          responseBody: 'host-secret-key',
        })
      },
    }
    const error = await failure()
    expect(APICallError.isInstance(error)).toBe(true)
    expect(error).toMatchObject({
      statusCode: 429,
      message: 'Your credit is used up',
    })
    expect(JSON.stringify(error)).not.toContain('secret')
    expect(streams).toBe(0)
  })

  it('stops the model when the asker stops', async () => {
    let aborted = false
    model = {
      doStream: async ({ abortSignal }) => {
        abortSignal?.addEventListener('abort', () => {
          aborted = true
        })
        return {
          stream: new ReadableStream({
            start(c) {
              c.enqueue({ type: 'text-start', id: 't' })
              c.enqueue({ type: 'text-delta', id: 't', delta: 'a' })
            },
          }),
        } as never
      },
    }
    const stop = new AbortController()
    const result = streamText({
      model: createSumoLinkModel({ baseUrl: base, model: 'm' }),
      prompt: 'hi',
      abortSignal: stop.signal,
    })
    for await (const _ of result.textStream) stop.abort()
    for (let i = 0; i < 100 && (!aborted || streams > 0); i++)
      await Bun.sleep(20)
    expect(aborted).toBe(true)
    expect(streams).toBe(0)
  })
})
