/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createLlamaKeepAliveFetch } from '../../src/lib/llama-keep-alive-fetch'

const URL = 'http://127.0.0.1:8080/v1/chat/completions'
const realFetch = globalThis.fetch
let sentBody: unknown
let reply: () => Response

beforeEach(() => {
  sentBody = undefined
  reply = () => new Response('{}', { status: 200 })
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    sentBody = init?.body
    return reply()
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
})

function post(body: unknown) {
  return {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

describe('createLlamaKeepAliveFetch', () => {
  it('asks the model manager to keep the model warm for the session, 30 min idle', async () => {
    await createLlamaKeepAliveFetch()(URL, post({ model: 'qwen3.6-27b' }))
    expect(JSON.parse(sentBody as string)).toEqual({
      model: 'qwen3.6-27b',
      keep_alive: 'session',
      idle_minutes: 30,
    })
  })

  it('sends a configured policy', async () => {
    await createLlamaKeepAliveFetch('1h', 45)(URL, post({ model: 'm' }))
    expect(JSON.parse(sentBody as string)).toMatchObject({
      keep_alive: '1h',
      idle_minutes: 45,
    })
  })

  it('never overrides values the caller already set', async () => {
    await createLlamaKeepAliveFetch()(
      URL,
      post({ model: 'm', keep_alive: 0, idle_minutes: 5 }),
    )
    expect(JSON.parse(sentBody as string)).toMatchObject({
      keep_alive: 0,
      idle_minutes: 5,
    })
  })

  it('leaves non-JSON and absent bodies untouched', async () => {
    const fetchWithKeepAlive = createLlamaKeepAliveFetch()
    await fetchWithKeepAlive(URL, post('not json'))
    expect(sentBody).toBe('not json')
    await fetchWithKeepAlive(URL, post('[1,2]'))
    expect(sentBody).toBe('[1,2]')
    await fetchWithKeepAlive(URL, { method: 'GET' })
    expect(sentBody).toBeUndefined()
  })

  it('surfaces the model manager error message instead of a generic one', async () => {
    reply = () =>
      new Response(
        JSON.stringify({ error: { message: 'model qwen-x not found' } }),
        { status: 404, statusText: 'Not Found' },
      )
    await expect(
      createLlamaKeepAliveFetch()(URL, post({ model: 'qwen-x' })),
    ).rejects.toThrow('model qwen-x not found')
  })
})
