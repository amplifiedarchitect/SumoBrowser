import { describe, expect, it } from 'bun:test'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import { executeTool } from './framework'
import { sumo_tor_new_circuit, sumo_tor_open } from './tor'

function fakeSession(states: Array<{ state: string; progress: number }>) {
  const calls: Array<{ method: string; params: unknown }> = []
  let poll = 0
  const session = {
    cdp: async (method: string, params: unknown) => {
      calls.push({ method, params })
      if (method === 'Tor.openWindow') {
        return {
          targetId: 'TOR-TARGET',
          status: { ...states[0], socksPort: 9150 },
        }
      }
      const s = states[Math.min(++poll, states.length - 1)]
      return { status: { ...s, socksPort: 9150 } }
    },
    pages: {
      list: async () => [
        { pageId: 1, targetId: 'OTHER' },
        { pageId: 7, targetId: 'TOR-TARGET' },
      ],
    },
  } as unknown as BrowserSession
  return { session, calls }
}

describe('sumo_tor_open', () => {
  it('opens the url and waits until Tor is connected', async () => {
    const { session, calls } = fakeSession([
      { state: 'bootstrapping', progress: 10 },
      { state: 'ready', progress: 100 },
    ])
    const result = await executeTool(
      sumo_tor_open,
      { url: 'https://check.torproject.org/' },
      { session },
    )
    expect(result.isError).toBeFalsy()
    expect(calls.map((c) => c.method)).toEqual([
      'Tor.openWindow',
      'Tor.getStatus',
    ])
    expect(calls[0].params).toEqual({ url: 'https://check.torproject.org/' })
    expect(result.structuredContent).toMatchObject({
      page: 7,
      targetId: 'TOR-TARGET',
      status: { state: 'ready', progress: 100 },
    })
  })

  it('reports a Tor failure as an error', async () => {
    const { session } = fakeSession([
      { state: 'starting', progress: 0 },
      { state: 'failed', progress: 0 },
    ])
    const result = await executeTool(sumo_tor_open, {}, { session })
    expect(result.isError).toBe(true)
  })

  it('can return without waiting', async () => {
    const { session, calls } = fakeSession([{ state: 'starting', progress: 0 }])
    const result = await executeTool(
      sumo_tor_open,
      { waitForConnected: false },
      { session },
    )
    expect(result.isError).toBeFalsy()
    expect(calls.map((c) => c.method)).toEqual(['Tor.openWindow'])
  })
})

describe('sumo_tor_new_circuit', () => {
  it('asks for a new circuit for the page', async () => {
    const calls: Array<{ method: string; params: unknown }> = []
    const session = {
      cdp: async (method: string, params: unknown) => {
        calls.push({ method, params })
        return { status: { state: 'ready', progress: 100, socksPort: 9150 } }
      },
      pages: {
        getInfo: (id: number) =>
          id === 7 ? { pageId: 7, targetId: 'TOR-TARGET' } : undefined,
        list: async () => [],
      },
    } as unknown as BrowserSession
    const result = await executeTool(
      sumo_tor_new_circuit,
      { page: 7 },
      { session },
    )
    expect(result.isError).toBeFalsy()
    expect(calls).toEqual([
      { method: 'Tor.newCircuitForSite', params: { targetId: 'TOR-TARGET' } },
    ])
    const unknown = await executeTool(
      sumo_tor_new_circuit,
      { page: 9 },
      { session },
    )
    expect(unknown.isError).toBe(true)
  })
})
