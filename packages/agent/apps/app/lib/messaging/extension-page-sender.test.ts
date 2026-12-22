import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { withTabSelection } from '@/lib/selected-text/tab-selection'
import { isExtensionPage } from './extension-page-sender'

const ROOT = 'chrome-extension://ecofhaglfmcenbodjofeljcmbjidndea/'

describe('isExtensionPage', () => {
  it("accepts Sumo's own pages", () => {
    expect(isExtensionPage({ url: `${ROOT}app.html#/settings` }, ROOT)).toBe(
      true,
    )
    expect(isExtensionPage({ url: `${ROOT}sidepanel.html` }, ROOT)).toBe(true)
  })

  it('refuses a content script, whose sender is the web page', () => {
    expect(isExtensionPage({ url: 'https://evil.example/' }, ROOT)).toBe(false)
    expect(
      isExtensionPage({ url: `https://evil.example/?${ROOT}app.html` }, ROOT),
    ).toBe(false)
    expect(
      isExtensionPage(
        { url: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/a.html' },
        ROOT,
      ),
    ).toBe(false)
    expect(isExtensionPage({}, ROOT)).toBe(false)
  })
})

describe('content scripts', () => {
  it('never touch storage: the background closes it to them', () => {
    const dir = join(import.meta.dir, '../../entrypoints')
    const files = readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (!name.includes('content')) return []
      return statSync(path).isDirectory()
        ? readdirSync(path).map((file) => join(path, file))
        : [path]
    })
    expect(files.length).toBeGreaterThan(2)
    for (const file of files) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/Storage\b|[./]storage\b/)
    }
  })
})

describe('withTabSelection', () => {
  const selection = {
    text: 'hi',
    pageUrl: 'https://a.example/',
    pageTitle: 'A',
  }

  it("keeps a tab's selection and drops it when it is gone", () => {
    const one = withTabSelection({}, 7, selection, 1)
    expect(one).toEqual({ '7': { ...selection, tabId: 7, timestamp: 1 } })
    expect(withTabSelection(one, 7, null)).toEqual({})
    expect(withTabSelection(one, 7, { ...selection, text: '' })).toEqual({})
  })

  it('returns the same map when nothing changes', () => {
    const map = withTabSelection({}, 7, selection, 1)
    expect(withTabSelection(map, 8, null)).toBe(map)
  })
})
