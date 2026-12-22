import { describe, expect, it } from 'bun:test'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import { executeTool } from './framework'
import { sumo_shields_set, sumo_shields_status } from './shields'

const status = {
  host: 'www.example.com',
  enabled: true,
  siteOverride: false,
  globalEnabled: true,
  protections: { ads: true, fingerprinting: true, cookies: true, https: true },
  blockedCount: 3,
  blockedHosts: [
    { host: 'ads.example.net', count: 2 },
    { host: 'track.example.org', count: 1 },
  ],
}

function fakeSession(result = status) {
  const calls: Array<{ method: string; params: unknown }> = []
  const page = { pageId: 4, targetId: 'TARGET-4', tabId: 40 }
  const session = {
    cdp: async (method: string, params: unknown) => {
      calls.push({ method, params })
      return { status: result }
    },
    pages: {
      getActive: async () => page,
      getInfo: (pageId: number) => (pageId === 4 ? page : undefined),
      list: async () => [page],
    },
  } as unknown as BrowserSession
  return { session, calls }
}

function textOf(result: Awaited<ReturnType<typeof executeTool>>) {
  return result.content
    .filter(
      (item): item is { type: 'text'; text: string } =>
        item.type === 'text' && typeof item.text === 'string',
    )
    .map((item) => item.text)
    .join('\n')
}

describe('sumo_shields_status', () => {
  it('asks for the active page by default', async () => {
    const { session, calls } = fakeSession()
    const result = await executeTool(sumo_shields_status, {}, { session })
    expect(result.isError).toBeFalsy()
    expect(calls).toEqual([
      { method: 'Shields.getStatus', params: { targetId: 'TARGET-4' } },
    ])
    expect(result.structuredContent).toEqual({ status })
    const text = textOf(result)
    expect(text).toContain('Shields on for www.example.com (global switch')
    expect(text).toContain('Blocked on this page: 3')
    expect(text).toContain('Protections: ads on, fingerprinting on')
    // Blocked hosts come from the page's requests: fenced as untrusted.
    expect(text).toContain('UNTRUSTED_PAGE_CONTENT')
    expect(text).toContain('- ads.example.net: 2')
  })

  it('takes a page id or a url, not both', async () => {
    const { session, calls } = fakeSession()
    await executeTool(sumo_shields_status, { page: 4 }, { session })
    await executeTool(sumo_shields_status, { url: 'example.com' }, { session })
    expect(calls.map((c) => c.params)).toEqual([
      { targetId: 'TARGET-4' },
      { url: 'example.com' },
    ])
    const both = await executeTool(
      sumo_shields_status,
      { page: 4, url: 'example.com' },
      { session },
    )
    expect(both.isError).toBe(true)
    const unknown = await executeTool(
      sumo_shields_status,
      { page: 9 },
      { session },
    )
    expect(unknown.isError).toBe(true)
  })
})

describe('sumo_shields_set', () => {
  it('sends the switch and the reload choice', async () => {
    const off = { ...status, enabled: false, siteOverride: true }
    const { session, calls } = fakeSession(off)
    const result = await executeTool(
      sumo_shields_set,
      { page: 4, enabled: false, reload: false },
      { session },
    )
    expect(result.isError).toBeFalsy()
    expect(calls).toEqual([
      {
        method: 'Shields.setSiteEnabled',
        params: { targetId: 'TARGET-4', enabled: false, reload: false },
      },
    ])
    expect(textOf(result)).toContain(
      'Shields off for www.example.com (site setting',
    )
  })

  it('sends one protection to its own command', async () => {
    const noFp = {
      ...status,
      protections: { ...status.protections, fingerprinting: false },
    }
    const { session, calls } = fakeSession(noFp)
    const result = await executeTool(
      sumo_shields_set,
      { url: 'example.com', enabled: false, protection: 'fingerprinting' },
      { session },
    )
    expect(result.isError).toBeFalsy()
    expect(calls).toEqual([
      {
        method: 'Shields.setSiteProtection',
        params: {
          url: 'example.com',
          enabled: false,
          protection: 'fingerprinting',
        },
      },
    ])
    expect(textOf(result)).toContain('fingerprinting off')
    const bad = await executeTool(
      sumo_shields_set,
      { url: 'example.com', enabled: false, protection: 'popups' },
      { session },
    )
    expect(bad.isError).toBe(true)
  })
})
