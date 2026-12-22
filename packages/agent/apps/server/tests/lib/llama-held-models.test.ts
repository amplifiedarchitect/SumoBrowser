/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  clearHeldModels,
  heldModels,
  llamaOrigin,
  loadedModelIds,
  releaseHeldModels,
} from '../../src/lib/llama-held-models'
import { createLlamaKeepAliveFetch } from '../../src/lib/llama-keep-alive-fetch'

const CHAT = 'http://127.0.0.1:8090/v1/chat/completions'
const realFetch = globalThis.fetch
let calls: string[]
let models: unknown

beforeEach(() => {
  clearHeldModels()
  calls = []
  models = { data: [{ id: 'qwen4', loaded: true }] }
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const href = String(url)
    calls.push(`${init?.method ?? 'GET'} ${href}`)
    if (href.endsWith('/v1/models')) return Response.json(models)
    return new Response('{}', { status: 200 })
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
  clearHeldModels()
})

function send(keepAlive: 'forever' | 'session', model = 'qwen4') {
  return createLlamaKeepAliveFetch(keepAlive)(CHAT, {
    method: 'POST',
    body: JSON.stringify({ model, messages: [] }),
  })
}

describe('Always loaded lasts while Sumo runs', () => {
  it('notes a model sent with Always loaded, and forgets it on another choice', async () => {
    await send('forever')
    expect(heldModels()).toEqual([
      { origin: 'http://127.0.0.1:8090', model: 'qwen4' },
    ])
    await send('session')
    expect(heldModels()).toEqual([])
  })

  it('unloads the model as Sumo closes, when the server still holds it', async () => {
    await send('forever')
    calls = []
    await releaseHeldModels()
    expect(calls).toEqual([
      'GET http://127.0.0.1:8090/v1/models',
      'POST http://127.0.0.1:8090/api/unload',
    ])
    expect(heldModels()).toEqual([])
  })

  it('leaves the server alone when another model is loaded now', async () => {
    await send('forever')
    models = {
      data: [
        { id: 'qwen4', loaded: false },
        { id: 'other', loaded: true },
      ],
    }
    calls = []
    await releaseHeldModels()
    expect(calls).toEqual(['GET http://127.0.0.1:8090/v1/models'])
  })

  it('asks nothing of any server when nothing was kept loaded', async () => {
    await send('session')
    calls = []
    await releaseHeldModels()
    expect(calls).toEqual([])
  })

  it('gives up after its time limit when the server does not answer', async () => {
    await send('forever')
    globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch
    const started = Date.now()
    await releaseHeldModels(200)
    expect(Date.now() - started).toBeLessThan(1000)
  })
})

describe('helpers', () => {
  it('finds the server of a request', () => {
    expect(llamaOrigin(CHAT)).toBe('http://127.0.0.1:8090')
    expect(llamaOrigin('http://host:1234/v1')).toBe('http://host:1234')
  })

  it('reads the loaded models of a model manager', () => {
    expect([
      ...loadedModelIds({
        data: [
          { id: 'a', loaded: true },
          { id: 'b', status: { value: 'loaded' } },
          { id: 'c', status: { value: 'unloaded' } },
          { id: 'd' },
        ],
      }),
    ]).toEqual(['a', 'b'])
  })
})
