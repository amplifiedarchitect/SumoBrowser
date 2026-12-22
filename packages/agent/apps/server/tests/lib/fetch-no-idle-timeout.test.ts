/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import '../../src/lib/fetch-no-idle-timeout'

describe('fetch with no idle timeout (bug list A1)', () => {
  it("a silent response is not cut at Bun's idle limit", async () => {
    // Headers and a first line, then silence, then the end: the shape of a
    // local model that streams a header and then reads a long prompt.
    const silentMs = 1_500
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      idleTimeout: 0,
      fetch() {
        const body = new ReadableStream({
          async start(controller) {
            controller.enqueue(new TextEncoder().encode('data: one\n\n'))
            await Bun.sleep(silentMs)
            controller.enqueue(new TextEncoder().encode('data: two\n\n'))
            controller.close()
          },
        })
        return new Response(body, {
          headers: { 'content-type': 'text/event-stream' },
        })
      },
    })
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/`)
      expect(await response.text()).toBe('data: one\n\ndata: two\n\n')
    } finally {
      server.stop(true)
    }
  })

  it('every fetch without its own timeout gets timeout: false', async () => {
    const seen: unknown[] = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => new Response('ok'),
    })
    try {
      // The installed wrapper hands Bun timeout: false; an explicit value
      // (or an AbortSignal) is the caller's and passes through.
      const url = `http://127.0.0.1:${server.port}/`
      seen.push(await (await fetch(url)).text())
      seen.push(
        await (await fetch(url, { signal: AbortSignal.timeout(5_000) })).text(),
      )
      expect(seen).toEqual(['ok', 'ok'])
      expect(
        (globalThis.fetch as unknown as Record<symbol, unknown>)[
          Symbol.for('sumo.fetch-no-idle-timeout')
        ],
      ).toBe(true)
    } finally {
      server.stop(true)
    }
  })
})
