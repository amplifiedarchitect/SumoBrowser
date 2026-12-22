import { beforeAll, describe, expect, it } from 'bun:test'
import { getFavicons, localFaviconUrl } from './getFavicons'

beforeAll(() => {
  ;(globalThis as { chrome?: unknown }).chrome = {
    runtime: {
      getURL: (path: string) =>
        `chrome-extension://ecofhaglfmcenbodjofeljcmbjidndea${path}`,
    },
  }
})

describe('favicons (Sumo)', () => {
  it('come from the local favicon cache, never a remote service', () => {
    const url = new URL(getFavicons('example.com'))
    expect(url.protocol).toBe('chrome-extension:')
    expect(url.host).toBe('ecofhaglfmcenbodjofeljcmbjidndea')
    expect(url.pathname).toBe('/_favicon/')
    expect(url.searchParams.get('pageUrl')).toBe('https://example.com')
    expect(url.searchParams.get('size')).toBe('28')
    expect(localFaviconUrl('https://claude.ai', 128)).not.toContain('google')
  })
})
