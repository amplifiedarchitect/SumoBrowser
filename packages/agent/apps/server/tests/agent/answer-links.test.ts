/**
 * Links in an answer open what they name (Tyler's TV stand run: each item's link was the page of results).
 */
import { describe, expect, it } from 'bun:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { SeenLinks } from '@sumo/browser-core/core/seen-links'
import {
  createAnswerLinksMiddleware,
  isSearchPage,
  repairLinks,
} from '../../src/agent/answer-links'

const RESULTS = 'https://www.shop.example/s?k=55+inch+tv+stand'
const TAIL = `/ref=sr_1?dib=${'eyJ2IjoiMSJ9'.repeat(40)}`
const item = (id: string) => `https://www.shop.example/dp/${id}${TAIL}`
const STANDS: Record<string, string> = {
  JAR3: 'JARHETUN TV Stand for 55 Inch TV, Entertainment Center with 3-Tier Open Shelves, Rustic Brown',
  JARD: 'JARHETUN TV Stand with Fabric Drawer for 50-55 Inch TV, Industrial, Rustic Brown',
  FURI: 'Furinno JAYA Large Entertainment Stand for TV Up to 55 Inch, Blackwood',
  BLK1: 'HOOBRO TV Stand for 55 Inch TV, Black',
  BLK2: 'Yaheetech TV Stand for 55 Inch TV, Black',
  BLK3: 'Rolanstar TV Stand with LED for 55 Inch TV, Black',
  BLK4: 'Vasagle TV Stand for 55 Inch TV, Black',
  OAK1: 'Homail TV Stand for 55 Inch TV, Oak',
}

function page(extra: { name: string; href: string; page: string }[] = []) {
  const links = new SeenLinks()
  for (const [id, name] of Object.entries(STANDS)) {
    links.note({ name, href: item(id), page: RESULTS })
  }
  for (const link of extra) links.note(link)
  return links
}

describe('an item’s link', () => {
  it('that opens the page of results gets the item’s own address', () => {
    const names = {
      JAR3: 'JARHETUN TV Stand for 55 Inch TV, 3-Tier Open Shelves, Rustic Brown',
      JARD: 'JARHETUN TV Stand with Fabric Drawer for 50–55" TVs',
      FURI: 'Furinno JAYA Large Entertainment Stand for TVs up to 55"',
      OAK1: 'Homail TV Stand',
    }
    for (const [id, name] of Object.entries(names)) {
      expect(repairLinks(`**[${name}](${RESULTS})** — $44.99`, page())).toBe(
        `**[${name}](${item(id)})** — $44.99`,
      )
    }
  })

  it('whose address was cut is completed', () => {
    const cut = `${item('JAR3').slice(0, 300)}…`
    expect(repairLinks(`[the stand](${cut})`, page())).toBe(
      `[the stand](${item('JAR3')})`,
    )
  })

  it('cut where two addresses still read alike goes by its name', () => {
    const ad = (id: string) =>
      `https://ads.shop.example/clk?p=${'a'.repeat(320)}${id}`
    const links = page([
      { name: 'Furinno Econ Stand', href: ad('1'), page: RESULTS },
      { name: 'Mainstays Parsons Stand', href: ad('2'), page: RESULTS },
    ])
    expect(
      repairLinks(`[Furinno Econ](${ad('1').slice(0, 300)}…)`, links),
    ).toBe(`[Furinno Econ](${ad('1')})`)
  })
})

describe('a link stays as written when', () => {
  const same = (text: string, links = page()) =>
    expect(repairLinks(text, links)).toBe(text)

  it('it means the search itself', () => {
    same(`[55 inch TV stands](${RESULTS})`)
    same(`[all the results](${RESULTS})`)
    same(`[Black TV stands for 55 inch](${RESULTS})`)
    same(`[TV stands at Shop](${RESULTS})`)
  })

  it('it opens a page of its own', () => {
    same('[JARHETUN 3-Tier Rustic Brown](https://www.shop.example/dp/JAR3)')
    same('[Sumo (wrestling)](https://en.wikipedia.org/wiki/Sumo_(wrestling))')
  })

  it('no page of that site had the item', () => {
    same(`[Zinus Deluxe Platform Bed](${RESULTS})`)
    // Another site can't put its address behind this site's item.
    const other = page([
      {
        name: 'Zinus Deluxe Platform Bed',
        href: 'https://evil.example/pay',
        page: 'https://evil.example/',
      },
      {
        name: 'Zinus Deluxe Platform Bed',
        href: 'https://evil.example/frame',
        page: '',
      },
    ])
    same(`[Zinus Deluxe Platform Bed](${RESULTS})`, other)
  })
})

it('knows a page of results', () => {
  expect(isSearchPage(RESULTS)).toBe(true)
  expect(
    isSearchPage('https://www.bestbuy.com/site/searchpage.jsp?st=tv'),
  ).toBe(true)
  expect(isSearchPage('https://www.ebay.com/sch/i.html?_nkw=tv')).toBe(true)
  expect(isSearchPage('https://www.shop.example/dp/JAR3?th=1')).toBe(false)
})

describe('while the answer streams', () => {
  async function streamed(deltas: string[]): Promise<string[]> {
    const parts: LanguageModelV4StreamPart[] = [
      { type: 'text-start', id: 't' },
      ...deltas.map(
        (delta) => ({ type: 'text-delta', id: 't', delta }) as const,
      ),
      { type: 'text-end', id: 't' },
    ]
    const { wrapStream } = createAnswerLinksMiddleware(page())
    const result = await wrapStream?.({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part)
            controller.close()
          },
        }),
      }),
    } as never)
    const out: string[] = []
    if (!result) throw new Error('no stream')
    for await (const part of result.stream as unknown as AsyncIterable<LanguageModelV4StreamPart>) {
      if (part.type === 'text-delta') out.push(part.delta)
    }
    return out
  }

  it('a link in pieces is repaired, and other text is not held back', async () => {
    const text = `Cheapest: [Furinno JAYA Large Stand](${RESULTS}) at $61`
    const out = await streamed([...text])
    expect(out.join('')).toBe(
      `Cheapest: [Furinno JAYA Large Stand](${item('FURI')}) at $61`,
    )
    expect(out.slice(0, 10).join('')).toBe('Cheapest: ')
  })

  it('text that only looks like a link comes out whole', async () => {
    for (const text of [
      '- [ ] todo\n- [x] done',
      'an open [bracket',
      '[a] (b) [c](d',
    ]) {
      expect((await streamed([...text])).join('')).toBe(text)
    }
  })
})
