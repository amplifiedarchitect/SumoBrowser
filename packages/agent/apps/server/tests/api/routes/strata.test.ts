/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * The Strata control routes against a fake Strata server that answers as
 * Strata's docs/DETAILS.md and serve/server.py describe: GET /health, POST
 * /load and POST /unload (JSON only, 409 while a request runs).
 */

import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { createStrataRoutes } from '../../../src/api/routes/strata'

interface FakeStrata {
  loaded: boolean
  busy: boolean
  loadError: string | null
  /** Strata answers 200 to /unload but keeps the model (a broken server). */
  ignoreUnload: boolean
  /** /health's service: 'sumo-run' (SumoServe) or 'strata' (the Strata it is built from). */
  service: string
  requests: Array<{ method: string; path: string; contentType: string }>
}

const fake: FakeStrata = {
  loaded: false,
  busy: false,
  loadError: null,
  ignoreUnload: false,
  service: 'sumo-run',
  requests: [],
}

const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const url = new URL(req.url)
    const contentType = req.headers.get('content-type') ?? ''
    fake.requests.push({ method: req.method, path: url.pathname, contentType })
    if (req.method === 'GET' && url.pathname === '/health') {
      return Response.json({
        status: 'ok',
        max_context: 131072,
        model: 'qwen3.8-flash-next',
        family: 'flash-next',
        images: false,
        api_key: false,
        image_generation: false,
        loaded: fake.loaded,
        service: fake.service,
      })
    }
    if (req.method === 'POST' && ['/load', '/unload'].includes(url.pathname)) {
      if (!contentType.includes('application/json')) {
        return Response.json(
          { error: { message: 'Content-Type must be application/json' } },
          { status: 415 },
        )
      }
      if (url.pathname === '/unload') {
        if (fake.busy) return Response.json({ status: 'busy' }, { status: 409 })
        const was = fake.loaded
        if (!fake.ignoreUnload) fake.loaded = false
        return Response.json({ status: was ? 'unloaded' : 'not loaded' })
      }
      if (fake.loadError) {
        return Response.json(
          { error: { type: 'server_error', message: fake.loadError } },
          { status: 503, headers: { 'Retry-After': '15' } },
        )
      }
      fake.loaded = true
      return Response.json({ status: 'loaded' })
    }
    return Response.json({ error: { message: 'not found' } }, { status: 404 })
  },
})

afterAll(() => server.stop(true))

beforeEach(() => {
  fake.service = 'sumo-run'
  fake.loaded = false
  fake.busy = false
  fake.loadError = null
  fake.ignoreUnload = false
  fake.requests = []
})

const routes = createStrataRoutes()
const baseUrl = `http://127.0.0.1:${server.port}/v1`

function post(path: '/load' | '/unload', body: Record<string, unknown>) {
  return routes.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('strata control routes', () => {
  it('reads the load state from /health', async () => {
    const res = await routes.request(
      `/status?baseUrl=${encodeURIComponent(baseUrl)}`,
    )
    expect(await res.json()).toEqual({
      supported: true,
      loaded: false,
      model: 'qwen3.8-flash-next',
      family: 'flash-next',
    })
    expect(fake.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /health',
    ])
  })

  it('loads with a JSON POST /load and says loaded only after /health agrees', async () => {
    const res = await post('/load', { baseUrl })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      loaded: true,
      model: 'qwen3.8-flash-next',
    })
    expect(fake.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /load',
      'GET /health',
    ])
    expect(fake.requests[0]?.contentType).toContain('application/json')
  })

  it("passes Strata's reason through when it cannot load", async () => {
    fake.loadError = 'the GPU is in use by another program'
    const res = await post('/load', { baseUrl })
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({
      loaded: false,
      reason: 'the GPU is in use by another program',
    })
  })

  it('unloads and checks /health before saying unloaded', async () => {
    fake.loaded = true
    const res = await post('/unload', { baseUrl })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ unloaded: true })
    expect(fake.loaded).toBe(false)
    expect(fake.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /unload',
      'GET /health',
    ])
  })

  it('never says unloaded while Strata still reports the model loaded', async () => {
    fake.loaded = true
    fake.ignoreUnload = true
    const res = await post('/unload', { baseUrl })
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({
      unloaded: false,
      reason: 'SumoServe still reports the model loaded',
    })
  })

  it('reports a running request (409) instead of unloading', async () => {
    fake.loaded = true
    fake.busy = true
    const res = await post('/unload', { baseUrl })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      unloaded: false,
      reason: 'a request is in progress. Try again when it finishes',
    })
    expect(fake.loaded).toBe(true)
  })

  it('reads the Strata it is built from as well', async () => {
    fake.service = 'strata'
    fake.loaded = true
    const res = await routes.request(
      `/status?baseUrl=${encodeURIComponent(baseUrl)}`,
    )
    expect(await res.json()).toMatchObject({ supported: true, loaded: true })
  })

  it('tells a server that is not SumoServe apart', async () => {
    const other = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => Response.json({ status: 'ok' }),
    })
    try {
      const res = await routes.request(
        `/status?baseUrl=${encodeURIComponent(`http://127.0.0.1:${other.port}/v1`)}`,
      )
      expect(await res.json()).toEqual({
        supported: false,
        reason: 'not a SumoServe or Strata server',
      })
    } finally {
      other.stop(true)
    }
  })

  it('degrades when nothing listens', async () => {
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      throw new Error('connect ECONNREFUSED')
    }) as unknown as typeof fetch
    try {
      const res = await routes.request('/status')
      expect(await res.json()).toEqual({
        supported: false,
        reason: 'connect ECONNREFUSED',
      })
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
