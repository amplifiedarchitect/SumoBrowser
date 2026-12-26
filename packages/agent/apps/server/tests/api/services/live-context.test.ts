/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, it } from 'bun:test'
import { liveServer } from '../../../src/api/services/live-context'

function store(contextWindow: number) {
  const saved: Array<Record<string, unknown>> = []
  return {
    saved,
    getWithCredentials: async () =>
      ({ id: 'p1', kind: 'llm', updatedAt: 1, contextWindow }) as never,
    upsert: async (row: Record<string, unknown>) => {
      saved.push(row)
      return row as never
    },
  }
}

describe('liveServer', () => {
  it("takes SumoServe's /health context for the run and the saved provider", async () => {
    const s = store(131072)
    const origins: string[] = []
    const live = await liveServer(
      {
        provider: 'sumo-run',
        providerId: 'p1',
        baseUrl: 'http://127.0.0.1:8790/v1',
      },
      131072,
      {
        health: async (o) => {
          origins.push(o)
          return { context: 65536, model: 'nemochonk-nano-95b-a7b' }
        },
        store: s,
      },
    )
    expect(live).toEqual({ context: 65536, model: 'nemochonk-nano-95b-a7b' })
    expect(origins).toEqual(['http://127.0.0.1:8790'])
    expect(s.saved).toEqual([{ id: 'p1', contextWindow: 65536 }])
  })

  it('keeps the saved window for other providers and when SumoServe says nothing', async () => {
    const s = store(8000)
    expect(
      await liveServer({ provider: 'openai', baseUrl: 'x' }, 8000, {
        health: async () => ({ context: 4000, model: 'other' }),
        store: s,
      }),
    ).toEqual({ context: 8000 })
    expect(
      await liveServer(
        { provider: 'strata', providerId: 'p1', baseUrl: 'http://h:8080' },
        8000,
        { health: async () => ({}), store: s },
      ),
    ).toEqual({ context: 8000, model: undefined })
    expect(s.saved).toEqual([])
  })
})
