import { expect, test } from 'bun:test'
import { CUT, MAX_URL_CHARS, SeenLinks } from './seen-links'
import type { AXNode } from './snapshot/ax-types'
import { RefMap } from './snapshot/refs'
import { renderSnapshot } from './snapshot/render'

const LONG = `https://shop.example/item/dp/B0F13TD6JS/ref=sr_1_3?dib=${'eyJ2IjoiMSJ9'.repeat(40)}&th=1`

function shown(href: string, frameId?: string) {
  const links = new SeenLinks()
  const nodes = [
    {
      nodeId: '1',
      role: { value: 'RootWebArea' },
      childIds: ['2'],
      properties: [
        { name: 'url', value: { value: 'https://shop.example/s?k=stand' } },
      ],
    },
    {
      nodeId: '2',
      role: { value: 'link' },
      name: { value: 'JARHETUN TV Stand' },
      backendDOMNodeId: 7,
      properties: [{ name: 'url', value: { value: href } }],
    },
  ] as unknown as AXNode[]
  const { text } = renderSnapshot(nodes, {
    refs: new RefMap(),
    frameId,
    onLink: (link) => links.note(link),
  })
  return { links, url: text.match(/\[url="([^"]+)"\]/)?.[1] ?? '' }
}

test('an address the snapshot cut is found whole again', () => {
  const { links, url } = shown(LONG)
  expect(url.endsWith(CUT)).toBe(true)
  const whole = `https://shop.example${url}`
  expect(links.whole(whole)).toBe(LONG)
  expect(links.whole(encodeURI(whole))).toBe(LONG)
  // Copied without the mark.
  expect(links.whole(whole.slice(0, -1))).toBe(LONG)
})

test('any other address is left alone', () => {
  const { links } = shown(LONG)
  expect(links.whole(LONG)).toBeUndefined()
  expect(links.whole('https://shop.example/item/dp/B0F13TD6JS')).toBeUndefined()
  expect(links.whole(`https://shop.example/${CUT}`)).toBeUndefined()
  expect(
    links.whole(`https://other.example/${'a'.repeat(MAX_URL_CHARS)}${CUT}`),
  ).toBeUndefined()
})

test('a child frame’s link is kept without the page', () => {
  expect([...shown(LONG).links.all()][0]?.page).toBe(
    'https://shop.example/s?k=stand',
  )
  expect([...shown(LONG, 'frame-1').links.all()][0]?.page).toBe('')
})
