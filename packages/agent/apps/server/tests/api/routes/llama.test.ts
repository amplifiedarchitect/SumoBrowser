/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  contextFromArgs,
  contextFromPreset,
  createLlamaRoutes,
  isChatModel,
  LLAMA_DISCOVER_PORTS,
  lmStudioEntries,
  modelEntries,
  ollamaEntries,
  ollamaShowContext,
  unreachable,
} from '../../../src/api/routes/llama'

const originalFetch = globalThis.fetch
let calls: Array<{ url: string; body?: string }> = []
let respond: (url: string) => Response | Promise<Response>

beforeEach(() => {
  calls = []
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(url),
      body: typeof init?.body === 'string' ? init.body : undefined,
    })
    return respond(String(url))
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

const routes = createLlamaRoutes()

function unload(body: Record<string, unknown>) {
  return routes.request('/unload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('llama control routes', () => {
  it('reports the model manager load state from /api/ps', async () => {
    respond = () =>
      Response.json({ loaded_model: 'qwen3.6-27b', unload_eligible_in_s: 1799 })
    const res = await routes.request(
      `/status?baseUrl=${encodeURIComponent('http://localhost:8080/v1')}`,
    )
    expect(await res.json()).toEqual({
      supported: true,
      loaded_model: 'qwen3.6-27b',
      unload_eligible_in_s: 1799,
    })
    expect(calls[0]?.url).toBe('http://127.0.0.1:8080/api/ps')
  })

  it('defaults to the local llama-server and degrades when it is absent', async () => {
    respond = () => new Response('nope', { status: 404 })
    const res = await routes.request('/status')
    expect(await res.json()).toEqual({ supported: false, reason: 'status 404' })
    expect(calls[0]?.url).toBe('http://127.0.0.1:8080/api/ps')

    respond = () => {
      throw new Error('connect ECONNREFUSED')
    }
    const down = await routes.request('/status')
    expect(await down.json()).toEqual({
      supported: false,
      reason: 'connect ECONNREFUSED',
    })
  })

  it('unloads through the model manager endpoint', async () => {
    respond = () => Response.json({ ok: true })
    const res = await unload({ baseUrl: 'http://127.0.0.1:8080/v1' })
    expect(await res.json()).toEqual({ unloaded: true, method: 'api/unload' })
    expect(calls.map((c) => c.url)).toEqual([
      'http://127.0.0.1:8080/api/unload',
    ])
  })

  it('falls back to a keep_alive 0 completion on a stock llama-server', async () => {
    respond = (url) =>
      url.endsWith('/api/unload')
        ? new Response('', { status: 404 })
        : Response.json({ choices: [] })
    const res = await unload({ model: 'gemma-4-26b' })
    expect(await res.json()).toEqual({ unloaded: true, method: 'keep_alive:0' })
    expect(calls[1]?.url).toBe('http://127.0.0.1:8080/v1/chat/completions')
    expect(JSON.parse(calls[1]?.body ?? '{}')).toMatchObject({
      model: 'gemma-4-26b',
      max_tokens: 1,
      keep_alive: 0,
    })
  })

  it('does not guess a model for the fallback', async () => {
    respond = () => new Response('', { status: 405 })
    const res = await unload({})
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ unloaded: false })
    expect(calls).toHaveLength(1)
  })

  it('reports a model manager error as a 502', async () => {
    respond = () => new Response('busy', { status: 503 })
    const res = await unload({})
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ unloaded: false, reason: 'status 503' })
  })

  it('lists the model ids the server reports at /v1/models', async () => {
    respond = () =>
      Response.json({
        object: 'list',
        data: [{ id: 'model-a' }, { id: 'model-b' }, { id: 'model-a' }, {}],
      })
    const res = await routes.request(
      `/models?baseUrl=${encodeURIComponent('http://localhost:8080/v1')}`,
    )
    expect(await res.json()).toEqual({
      models: ['model-a', 'model-b'],
      entries: [{ id: 'model-a' }, { id: 'model-b' }],
    })
    expect(calls[0]?.url).toBe('http://127.0.0.1:8080/v1/models')
  })

  it('returns an empty model list when the server is down', async () => {
    respond = () => {
      throw new Error('connect ECONNREFUSED')
    }
    const res = await routes.request('/models')
    expect(await res.json()).toEqual({
      models: [],
      reason: 'connect ECONNREFUSED',
      reasonCode: 'refused',
    })
  })

  it('says why in a code the dialog words: refused, timeout, HTTP error', async () => {
    const refused = Object.assign(
      new Error('Unable to connect. Is the computer able to access the url?'),
      { code: 'ConnectionRefused' },
    )
    expect(unreachable(refused).reasonCode).toBe('refused')
    expect(
      unreachable(new DOMException('The operation timed out.', 'TimeoutError'))
        .reasonCode,
    ).toBe('timeout')
    expect(unreachable(new Error('socket hang up')).reasonCode).toBe('other')

    respond = () => new Response('', { status: 503 })
    const res = await routes.request('/models')
    expect(await res.json()).toEqual({
      models: [],
      reason: 'status 503',
      reasonCode: 'http',
      status: 503,
    })
  })
})

describe('llama server details for the add-model dialog', () => {
  it("reads one request's context from llama-server arguments", () => {
    expect(
      contextFromArgs(['llama-server', '-m', 'a.gguf', '-c', '65536']),
    ).toBe(65536)
    expect(contextFromArgs(['--ctx-size=32768'])).toBe(32768)
    // Four slots share the cache unless it is unified.
    expect(contextFromArgs(['--ctx-size', '65536', '-np', '4'])).toBe(16384)
    expect(contextFromArgs(['-c', '65536', '-np', '4', '--kv-unified'])).toBe(
      65536,
    )
    // 0 = the model's training length: unknown here.
    expect(contextFromArgs(['-c', '0'])).toBeUndefined()
    expect(contextFromArgs(['-m', 'a.gguf', '-ngl', '-1'])).toBeUndefined()
  })

  it('reads it from a router preset too', () => {
    expect(contextFromPreset('[qwen]\nctx-size = 131072\nparallel = 2\n')).toBe(
      65536,
    )
    expect(
      contextFromPreset('[qwen]\nctx-size = 8192\nkv-unified = true\n'),
    ).toBe(8192)
    expect(contextFromPreset('[qwen]\nmodel = a.gguf\n')).toBeUndefined()
  })

  it("tells each model's state and context the three ways servers say it", () => {
    expect(
      modelEntries({
        data: [
          // a router llama-server
          {
            id: 'router-a',
            status: {
              value: 'unloaded',
              args: ['llama-server', '--ctx-size', '40960'],
            },
          },
          {
            id: 'router-b',
            status: { value: 'loaded', args: [], preset: 'ctx-size = 8192' },
          },
          // a model manager (Sumo's broker shape)
          { id: 'broker-a', loaded: false, ctx_per_slot: 262144 },
          // a stock llama-server
          { id: 'stock', meta: { n_ctx: 8192 } },
          // nothing known
          { id: 'bare' },
        ],
      }),
    ).toEqual([
      { id: 'router-a', state: 'unloaded', contextLength: 40960 },
      { id: 'router-b', state: 'loaded', contextLength: 8192 },
      { id: 'broker-a', state: 'unloaded', contextLength: 262144 },
      { id: 'stock', contextLength: 8192 },
      { id: 'bare' },
    ])
  })

  it('finds the local servers that answer, on the usual ports', async () => {
    const strataHealth = () =>
      Response.json({ status: 'ok', service: 'strata' })
    const answers: Record<string, () => Response> = {
      'http://127.0.0.1:8090/v1/models': () =>
        Response.json({ data: [{ id: 'a' }, { id: 'b' }] }),
      'http://127.0.0.1:8091/v1/models': () =>
        Response.json({ data: [{ id: 'c' }] }),
      'http://127.0.0.1:11434/v1/models': () =>
        Response.json({ data: [{ id: 'llama3.2:latest' }] }),
      'http://127.0.0.1:11434/api/tags': () =>
        Response.json({ models: [{ name: 'llama3.2:latest' }] }),
      'http://127.0.0.1:1234/v1/models': () =>
        Response.json({ data: [{ id: 'm1' }, { id: 'm2' }] }),
      'http://127.0.0.1:1234/api/v0/models': () =>
        Response.json({ data: [{ id: 'm1', state: 'loaded' }] }),
      // Strata (its usual port 8095) says so at /health.
      'http://127.0.0.1:8095/v1/models': () =>
        Response.json({ data: [{ id: 'qwen4' }] }),
      'http://127.0.0.1:8095/health': strataHealth,
      // SumoServe (8790) says so at /health as 'sumo-run'.
      'http://127.0.0.1:8790/v1/models': () =>
        Response.json({ data: [{ id: 'qwen4-35b-a3b' }] }),
      'http://127.0.0.1:8790/health': () =>
        Response.json({ status: 'ok', service: 'sumo-run' }),
      // A Strata with an API key refuses the list but is still found.
      'http://127.0.0.1:8080/v1/models': () =>
        new Response('unauthorized', { status: 401 }),
      'http://127.0.0.1:8080/health': strataHealth,
      // Something else on 8000 that is not a model server.
      'http://127.0.0.1:8000/v1/models': () =>
        Response.json({ hello: 'world' }),
    }
    respond = (url) => {
      const answer = answers[url]
      if (answer) return answer()
      // The model manager on 8090 answers /api/ps but neither kind's list.
      if (url.endsWith('/api/tags') || url.endsWith('/api/v0/models')) {
        return new Response('not found', { status: 404 })
      }
      throw new Error('connect ECONNREFUSED')
    }
    const res = await routes.request('/discover')
    expect(await res.json()).toEqual({
      servers: [
        { baseUrl: 'http://127.0.0.1:8080/v1', models: 0, kind: 'strata' },
        { baseUrl: 'http://127.0.0.1:8090/v1', models: 2, kind: 'llama-cpp' },
        { baseUrl: 'http://127.0.0.1:8091/v1', models: 1, kind: 'llama-cpp' },
        { baseUrl: 'http://127.0.0.1:8095/v1', models: 1, kind: 'strata' },
        { baseUrl: 'http://127.0.0.1:8790/v1', models: 1, kind: 'sumo-run' },
        { baseUrl: 'http://127.0.0.1:1234/v1', models: 2, kind: 'lmstudio' },
        {
          baseUrl: 'http://127.0.0.1:11434/v1',
          models: 1,
          kind: 'ollama',
        },
      ],
      ports: LLAMA_DISCOVER_PORTS,
    })
    // Every usual port's list, and the kind lists only where a list answered;
    // nothing that loads a model.
    expect(LLAMA_DISCOVER_PORTS).toContain(11434)
    const asked = calls.map((c) => c.url)
    for (const port of LLAMA_DISCOVER_PORTS) {
      expect(asked).toContain(`http://127.0.0.1:${port}/v1/models`)
    }
    expect(asked.filter((u) => u.endsWith('/api/tags')).length).toBe(6)
    expect(LLAMA_DISCOVER_PORTS).toContain(8095)
    expect(LLAMA_DISCOVER_PORTS).toContain(8790)
    expect(asked.some((u) => /completions|show|props/.test(u))).toBe(false)
  })

  const context = (model: string) =>
    routes.request(
      `/context?baseUrl=${encodeURIComponent('http://127.0.0.1:8090/v1')}&model=${model}`,
    )

  it("reads a loaded model's context from /props, asking for that model", async () => {
    respond = (url) =>
      url.endsWith('/v1/models')
        ? Response.json({
            data: [
              { id: 'q', status: { value: 'loaded', args: ['-c', '9999'] } },
            ],
          })
        : Response.json({ default_generation_settings: { n_ctx: 32768 } })
    const res = await context('q')
    expect(await res.json()).toEqual({ contextLength: 32768, source: 'props' })
    expect(calls[1]?.url).toBe('http://127.0.0.1:8090/props?model=q')
  })

  it('never asks /props about an unloaded model (that would load it)', async () => {
    respond = () =>
      Response.json({
        data: [
          { id: 'q', status: { value: 'unloaded', args: ['-c', '40960'] } },
        ],
      })
    const res = await context('q')
    expect(await res.json()).toEqual({ contextLength: 40960, source: 'models' })
    expect(calls).toHaveLength(1)
  })

  it("asks a stock server's /props without a model, then its meta", async () => {
    respond = (url) =>
      url.endsWith('/v1/models')
        ? Response.json({ data: [{ id: 's', meta: { n_ctx: 8192 } }] })
        : Response.json({ default_generation_settings: { n_ctx: 0 } })
    const res = await context('s')
    expect(await res.json()).toEqual({ contextLength: 8192, source: 'models' })
    expect(calls[1]?.url).toBe('http://127.0.0.1:8090/props')
  })

  it('says unknown when the server reports nothing until it loads', async () => {
    respond = () => Response.json({ data: [{ id: 'q', loaded: false }] })
    const res = await context('q')
    expect(await res.json()).toEqual({
      contextLength: null,
      reason: 'not reported until the model loads',
    })
  })

  it('offers only models that chat: no audio, speech, image or embedding model', () => {
    expect(
      modelEntries({
        data: [
          // A model manager's audio-in models (speech and music helpers)
          {
            id: 'tl-listen-captioner',
            display_name: 'Qwen3-Omni 30B-A3B Captioner (audio in)',
            family: 'qwen3-omni',
          },
          { id: 'tl-listen-omni7b', family: 'qwen2.5-omni' },
          // Vision chat models stay
          {
            id: 'qwen4-35b-a3b',
            display_name: 'Qwen4 35B-A3B MoE (1 x 256K, vision)',
            vision: true,
          },
          {
            id: 'qwen3.8-flash-next',
            display_name:
              'Qwen3.8-Flash-Next (experts in RAM, hottest cached in VRAM)',
          },
          {
            id: 'qwen4-strata',
            architecture: {
              input_modalities: ['text', 'image'],
              output_modalities: ['text'],
            },
          },
          // The server says it makes images, or takes audio
          { id: 'painter', architecture: { output_modalities: ['image'] } },
          {
            id: 'listener',
            architecture: { input_modalities: ['audio', 'text'] },
          },
          // Names
          { id: 'whisper-large-v3' },
          { id: 'kokoro-82m' },
          { id: 'flux1-dev-q8' },
          { id: 'sdxl-turbo' },
          { id: 'nomic-embed-text' },
        ],
      }).map((entry) => entry.id),
    ).toEqual(['qwen4-35b-a3b', 'qwen3.8-flash-next', 'qwen4-strata'])
    expect(isChatModel({ id: 'llama-3.2-3b', type: 'llm' })).toBe(true)
    expect(isChatModel({ id: 'tts-1', type: 'llm' })).toBe(false)
    expect(isChatModel({ name: 'dimavz/whisper-tiny', details: {} })).toBe(
      false,
    )
  })

  it("reads LM Studio's and Ollama's own lists", () => {
    expect(
      lmStudioEntries({
        data: [
          {
            id: 'qwen',
            type: 'llm',
            state: 'loaded',
            max_context_length: 32768,
            loaded_context_length: 8192,
          },
          {
            id: 'gemma',
            type: 'vlm',
            state: 'not-loaded',
            max_context_length: 131072,
          },
          { id: 'nomic-embed', type: 'embeddings', state: 'not-loaded' },
        ],
      }),
    ).toEqual([
      { id: 'qwen', state: 'loaded', contextLength: 8192 },
      { id: 'gemma', state: 'unloaded', contextLength: 131072 },
    ])
    expect(
      ollamaEntries(
        { models: [{ name: 'llama3.2:latest' }, { name: 'qwen3:8b' }] },
        { models: [{ name: 'qwen3:8b', context_length: 4096 }] },
      ),
    ).toEqual([
      { id: 'llama3.2:latest', state: 'unloaded' },
      { id: 'qwen3:8b', state: 'loaded', contextLength: 4096 },
    ])
    expect(
      ollamaShowContext({
        parameters: 'stop "<|im_end|>"\nnum_ctx 16384',
        model_info: { 'qwen3.context_length': 40960 },
      }),
    ).toBe(16384)
    expect(
      ollamaShowContext({ model_info: { 'llama.context_length': 131072 } }),
    ).toBe(131072)
    expect(ollamaShowContext({})).toBeUndefined()
  })

  it('lists Ollama models with their load state, from its own API', async () => {
    respond = (url) => {
      if (url.endsWith('/v1/models')) {
        return Response.json({ data: [{ id: 'qwen3:8b' }] })
      }
      if (url.endsWith('/api/tags')) {
        return Response.json({ models: [{ name: 'qwen3:8b' }] })
      }
      if (url.endsWith('/api/ps')) return Response.json({ models: [] })
      throw new Error('unexpected')
    }
    const res = await routes.request(
      `/models?kind=ollama&baseUrl=${encodeURIComponent('http://127.0.0.1:11434/v1')}`,
    )
    expect(await res.json()).toEqual({
      models: ['qwen3:8b'],
      entries: [{ id: 'qwen3:8b', state: 'unloaded' }],
    })
  })

  it("reads an unloaded Ollama model's context from /api/show, never loading it", async () => {
    respond = (url) => {
      if (url.endsWith('/v1/models')) {
        return Response.json({ data: [{ id: 'qwen3:8b' }] })
      }
      if (url.endsWith('/api/tags')) {
        return Response.json({ models: [{ name: 'qwen3:8b' }] })
      }
      if (url.endsWith('/api/ps')) return Response.json({ models: [] })
      if (url.endsWith('/api/show')) {
        return Response.json({ model_info: { 'qwen3.context_length': 40960 } })
      }
      throw new Error('unexpected')
    }
    const res = await routes.request(
      `/context?kind=ollama&model=qwen3:8b&baseUrl=${encodeURIComponent('http://127.0.0.1:11434/v1')}`,
    )
    expect(await res.json()).toEqual({ contextLength: 40960, source: 'show' })
    const show = calls.find((c) => c.url.endsWith('/api/show'))
    expect(JSON.parse(show?.body ?? '{}')).toEqual({ model: 'qwen3:8b' })
    expect(calls.some((c) => /completions|generate|chat/.test(c.url))).toBe(
      false,
    )
  })

  it("reads LM Studio's context from its list", async () => {
    respond = (url) => {
      if (url.endsWith('/v1/models'))
        return Response.json({ data: [{ id: 'q' }] })
      if (url.endsWith('/api/v0/models')) {
        return Response.json({
          data: [{ id: 'q', state: 'not-loaded', max_context_length: 32768 }],
        })
      }
      throw new Error('unexpected')
    }
    const res = await routes.request(
      `/context?kind=lmstudio&model=q&baseUrl=${encodeURIComponent('http://127.0.0.1:1234/v1')}`,
    )
    expect(await res.json()).toEqual({
      contextLength: 32768,
      source: 'lmstudio',
    })
  })
})
