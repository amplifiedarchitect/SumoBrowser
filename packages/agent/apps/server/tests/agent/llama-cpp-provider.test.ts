/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: llama.cpp is a first-class, keyless provider in both provider
 * pipelines (chat, and /test-provider + /refine-prompt). Exercised through a
 * stubbed fetch rather than module mocks, which leak across test files.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { LLM_PROVIDERS, LLMProviderSchema } from '@sumo/shared/schemas/llm'
import { generateText, type LanguageModel, streamText } from 'ai'
import {
  createLanguageModel,
  serializesReasoningContent,
} from '../../src/agent/provider-factory'
import { createLLMProvider } from '../../src/lib/clients/llm/provider'

interface SentRequest {
  url: string
  headers: Headers
  body: Record<string, unknown>
}

const originalFetch = globalThis.fetch
let sent: SentRequest[] = []

beforeEach(() => {
  sent = []
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    sent.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    })
    return Response.json({
      id: 'x',
      object: 'chat.completion',
      created: 1,
      model: 'qwen3.6-27b',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'ok' },
          finish_reason: 'stop',
        },
      ],
    })
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

async function ask(model: LanguageModel) {
  return (await generateText({ model, prompt: 'hi', maxRetries: 0 })).text
}

describe('llama.cpp provider', () => {
  it('is accepted by the shared provider schema', () => {
    expect(LLMProviderSchema.parse('llama-cpp')).toBe(LLM_PROVIDERS.LLAMA_CPP)
  })

  it('needs no API key and defaults to a local llama-server on 8080', async () => {
    const { model } = await createLanguageModel({
      conversationId: 'c1',
      provider: LLM_PROVIDERS.LLAMA_CPP,
      model: 'qwen3.6-27b',
    })
    expect(await ask(model)).toBe('ok')
    expect(sent[0]?.url).toBe('http://127.0.0.1:8080/v1/chat/completions')
    expect(sent[0]?.headers.get('authorization')).toBeNull()
  })

  it('asks every local server for token usage while streaming', async () => {
    for (const provider of [
      LLM_PROVIDERS.LLAMA_CPP,
      LLM_PROVIDERS.STRATA,
      LLM_PROVIDERS.LMSTUDIO,
      LLM_PROVIDERS.OLLAMA,
    ]) {
      sent = []
      globalThis.fetch = (async (
        url: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        sent.push({
          url: String(url),
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)),
        })
        const events = [
          {
            choices: [
              { index: 0, delta: { role: 'assistant', content: 'ok' } },
            ],
          },
          { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
          { choices: [], usage: { prompt_tokens: 8690, completion_tokens: 3 } },
        ]
        const body = `${events.map((e) => `data: ${JSON.stringify({ id: 'x', created: 1, model: 'm', ...e })}`).join('\n\n')}\n\ndata: [DONE]\n\n`
        return new Response(body, {
          headers: { 'content-type': 'text/event-stream' },
        })
      }) as typeof fetch
      const { model } = await createLanguageModel({
        conversationId: 'c1',
        provider,
        model: 'm',
        baseUrl: 'http://127.0.0.1:8090/v1',
      })
      const result = streamText({ model, prompt: 'hi', maxRetries: 0 })
      const usage = await result.usage
      expect(sent[0]?.body.stream_options).toEqual({ include_usage: true })
      expect(usage.inputTokens).toBe(8690)
    }
  })

  it('keeps the model warm via keep_alive in both pipelines', async () => {
    const config = { provider: LLM_PROVIDERS.LLAMA_CPP, model: 'qwen3.6-27b' }
    const { model } = await createLanguageModel({
      ...config,
      conversationId: 'c1',
    })
    await ask(model)
    await ask(createLLMProvider(config))
    expect(sent).toHaveLength(2)
    for (const request of sent) {
      expect(request.body).toMatchObject({
        model: 'qwen3.6-27b',
        keep_alive: 'session',
        idle_minutes: 30,
      })
    }
  })

  it('sends the keep-alive policy chosen in Advanced Settings', async () => {
    const { model } = await createLanguageModel({
      conversationId: 'c1',
      provider: LLM_PROVIDERS.LLAMA_CPP,
      model: 'qwen3.6-27b',
      llamaKeepAlive: '1h',
      llamaIdleMinutes: 45,
    })
    await ask(model)
    expect(sent[0]?.body).toMatchObject({ keep_alive: '1h', idle_minutes: 45 })
  })

  it('uses a configured base URL, normalized to 127.0.0.1, in both pipelines', async () => {
    const config = {
      provider: LLM_PROVIDERS.LLAMA_CPP,
      model: 'qwen3.6-27b',
      baseUrl: 'http://localhost:9201/v1',
      apiKey: 'local-key',
    }
    const { model } = await createLanguageModel({
      ...config,
      conversationId: 'c1',
    })
    await ask(model)
    await ask(createLLMProvider(config))
    expect(sent).toHaveLength(2)
    for (const request of sent) {
      expect(request.url).toBe('http://127.0.0.1:9201/v1/chat/completions')
      expect(request.headers.get('authorization')).toBe('Bearer local-key')
    }
  })

  it('strips replayed reasoning like the other openai-compatible providers', () => {
    expect(serializesReasoningContent(LLM_PROVIDERS.LLAMA_CPP)).toBe(true)
  })
})
