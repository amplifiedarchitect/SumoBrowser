/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, it } from 'bun:test'
import { LAUNCH_KEY_HEADER } from '@sumo/shared/constants/agent-server'
import { installAgentServerAuth } from './agent-server-auth'

const KEY = 'e5'.repeat(32)

function setup() {
  const seen: Array<{ url: string; key: string | null; type: string | null }> =
    []
  const target = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      )
      seen.push({
        url: String(input instanceof Request ? input.url : input),
        key: headers.get(LAUNCH_KEY_HEADER),
        type: headers.get('Content-Type'),
      })
      return new Response('ok')
    }) as typeof fetch,
  }
  installAgentServerAuth(async () => ({ port: 9200, key: KEY }), target)
  return { target, seen }
}

// Release-plan §1 "Ports and keys": every request to the agent server carries
// the launch key, and no other address ever sees it.
describe('installAgentServerAuth', () => {
  it('adds the launch key to every request to the agent server', async () => {
    const { target, seen } = setup()
    await target.fetch('http://127.0.0.1:9200/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    await target.fetch(new URL('http://localhost:9200/system/health'))
    await target.fetch(new Request('http://127.0.0.1:9200/conversations'))
    expect(seen.map((s) => s.key)).toEqual([KEY, KEY, KEY])
    expect(seen[0]?.type).toBe('application/json')
  })

  it('never sends it anywhere else', async () => {
    const { target, seen } = setup()
    for (const url of [
      'http://127.0.0.1:9000/mcp',
      'http://127.0.0.1:9201/chat',
      'http://127.0.0.1:43123/control/status',
      'https://127.0.0.1:9200/chat',
      'http://example.com:9200/chat',
      'http://127.0.0.2:9200/chat',
    ]) {
      await target.fetch(url)
    }
    expect(seen.every((s) => s.key === null)).toBe(true)
  })

  it('wraps a context once', async () => {
    const { target, seen } = setup()
    installAgentServerAuth(
      async () => ({ port: 9200, key: 'f'.repeat(64) }),
      target,
    )
    await target.fetch('http://127.0.0.1:9200/health')
    expect(seen[0]?.key).toBe(KEY)
  })
})
