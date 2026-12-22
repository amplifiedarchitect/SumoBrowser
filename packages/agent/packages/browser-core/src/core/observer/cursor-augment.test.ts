import { describe, expect, test } from 'bun:test'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { findCursorHits } from './cursor-augment'

// A browser that answers each request after a delay, as a phone over SumoLink does. Counts how many
// requests are in flight at once.
function slowSession(hits: number, gone: Set<string>) {
  let inFlight = 0
  let peak = 0
  const answer = async <T>(value: T): Promise<T> => {
    inFlight++
    peak = Math.max(peak, inFlight)
    await new Promise((r) => setTimeout(r, 20))
    inFlight--
    return value
  }
  const scan = Array.from({ length: hits }, () => ({
    reasons: ['cursor:pointer'],
  }))
  const requests: string[] = []
  const session = {
    Runtime: {
      evaluate: () => {
        requests.push('Runtime.evaluate')
        return answer({ result: hits ? { objectId: 'scan' } : {} })
      },
      getProperties: () => {
        requests.push('Runtime.getProperties')
        return answer({
          result: [
            {
              name: '0',
              value: { type: 'string', value: JSON.stringify(scan) },
            },
            ...scan.map((_, i) => ({
              name: String(i + 1),
              value: { type: 'object', objectId: `obj-${i}` },
            })),
            { name: 'length', value: { type: 'number', value: hits + 1 } },
          ],
        })
      },
      releaseObjectGroup: () => {
        requests.push('Runtime.releaseObjectGroup')
        return answer({})
      },
    },
    DOM: {
      describeNode: ({ objectId }: { objectId: string }) => {
        requests.push('DOM.describeNode')
        const index = objectId.slice(4)
        if (gone.has(index)) return Promise.reject(new Error('no node'))
        return answer({ node: { backendNodeId: 1000 + Number(index) } })
      },
    },
  } as unknown as ProtocolApi
  return { session, peak: () => peak, requests }
}

describe('findCursorHits', () => {
  test('resolves every hit at once, not one round trip after another', async () => {
    const { session, peak } = slowSession(200, new Set())
    const started = Date.now()
    const hits = await findCursorHits(session)
    expect(hits.size).toBe(200)
    expect(hits.get(1000)).toEqual(['cursor:pointer'])
    expect(hits.get(1199)).toEqual(['cursor:pointer'])
    expect(peak()).toBe(200)
    // One by one: 200 hits x 20 ms = 4 s. At once: three round trips.
    expect(Date.now() - started).toBeLessThan(1500)
  })

  test('one request per hit, after two for the whole page', async () => {
    const { session, requests } = slowSession(50, new Set())
    await findCursorHits(session)
    expect(requests.filter((r) => r === 'Runtime.evaluate')).toHaveLength(1)
    expect(requests.filter((r) => r === 'Runtime.getProperties')).toHaveLength(
      1,
    )
    expect(requests.filter((r) => r === 'DOM.describeNode')).toHaveLength(50)
    expect(requests).toContain('Runtime.releaseObjectGroup')
  })

  test('a page without hits costs one request', async () => {
    const { session, requests } = slowSession(0, new Set())
    expect((await findCursorHits(session)).size).toBe(0)
    expect(requests).toEqual(['Runtime.evaluate'])
  })

  test('skips a hit whose element vanished, keeps the rest', async () => {
    const { session } = slowSession(5, new Set(['2']))
    const hits = await findCursorHits(session)
    expect([...hits.keys()]).toEqual([1000, 1001, 1003, 1004])
  })
})

/*
 * A page for the scan itself: just enough DOM for the scan script, run for real
 * against it. Each element has a box, a computed style and text nodes.
 */
interface Box {
  left: number
  top: number
  width: number
  height: number
}

interface FakeText {
  nodeValue: string
  parentElement: FakeEl | null
  box: Box
}

interface FakeEl {
  tagName: string
  attrs: Record<string, string>
  style: {
    cursor: string
    display: string
    overflowX: string
    overflowY: string
    textOverflow: string
  }
  box: Box
  hidden: boolean
  parentElement: FakeEl | null
  children: Array<FakeEl | FakeText>
}

function rect(b: Box) {
  return {
    ...b,
    right: b.left + b.width,
    bottom: b.top + b.height,
  }
}

const BOX = { left: 0, top: 0, width: 100, height: 20 }

function el(
  tag: string,
  opts: {
    attrs?: Record<string, string>
    cursor?: string
    overflow?: string
    box?: Box
    hidden?: boolean
    ellipsis?: boolean
    display?: string
  },
  ...children: Array<FakeEl | string | [string, Box]>
): FakeEl {
  const node: FakeEl = {
    tagName: tag.toUpperCase(),
    attrs: { ...opts.attrs },
    style: {
      cursor: opts.cursor ?? 'auto',
      display: opts.display ?? 'block',
      overflowX: opts.overflow ?? 'visible',
      overflowY: opts.overflow ?? 'visible',
      textOverflow: opts.ellipsis ? 'ellipsis' : 'clip',
    },
    box: opts.box ?? BOX,
    hidden: opts.hidden ?? false,
    parentElement: null,
    children: [],
  }
  for (const child of children) {
    if (typeof child === 'string' || Array.isArray(child)) {
      const [text, box] = typeof child === 'string' ? [child, node.box] : child
      node.children.push({ nodeValue: text, parentElement: node, box })
    } else {
      child.parentElement = node
      node.children.push(child)
    }
  }
  return node
}

function elements(root: FakeEl): FakeEl[] {
  return root.children.flatMap((c) =>
    'tagName' in c ? [c, ...elements(c)] : [],
  )
}

function texts(root: FakeEl): FakeText[] {
  return root.children.flatMap((c) => ('tagName' in c ? texts(c) : [c]))
}

/** What a scan did to the page besides reading it. */
interface ScanTrace {
  /** Elements whose computed style was read, by id attribute. */
  styled: Set<string>
  /** Attribute writes and removals. */
  writes: number
}

/** Runs the scan against `body` and answers each hit's words, by its id attribute. */
async function scanWords(
  body: FakeEl,
  trace: ScanTrace = { styled: new Set(), writes: 0 },
): Promise<Record<string, string>> {
  const all = elements(body)
  const asDom = (e: FakeEl) => ({
    tagName: e.tagName,
    getAttribute: (n: string) => e.attrs[n] ?? null,
    hasAttribute: (n: string) => n in e.attrs,
    setAttribute: (n: string, v: string) => {
      trace.writes++
      e.attrs[n] = v
    },
    removeAttribute: (n: string) => {
      trace.writes++
      delete e.attrs[n]
    },
    contains: (other: { fake: FakeEl }) => {
      for (let a: FakeEl | null = other.fake; a; a = a.parentElement) {
        if (a === e) return true
      }
      return false
    },
    onclick: null,
    isContentEditable: false,
    getBoundingClientRect: () => rect(e.box),
    checkVisibility: () => !e.hidden,
    fake: e,
  })
  // One wrapper per element, so identity checks (Set, ===) hold; parents point at wrappers.
  const wrapped = new Map(all.map((e) => [e, asDom(e)]))
  const dom = (e: FakeEl) => wrapped.get(e) as ReturnType<typeof asDom>
  for (const e of all) {
    Object.defineProperty(dom(e), 'parentElement', {
      get: () =>
        e.parentElement && e.parentElement !== body
          ? dom(e.parentElement)
          : null,
    })
  }
  const textDom = (t: FakeText) => ({
    nodeValue: t.nodeValue,
    parentElement:
      t.parentElement && t.parentElement !== body ? dom(t.parentElement) : null,
    box: t.box,
  })
  const document = {
    body: { querySelectorAll: () => all.map(dom) },
    createTreeWalker: (root: { fake: FakeEl }) => {
      const list = texts(root.fake).map(textDom)
      let i = 0
      return { nextNode: () => list[i++] ?? null }
    },
    createRange: () => {
      let box = BOX
      return {
        selectNodeContents: (t: { box: Box }) => {
          box = t.box
        },
        getBoundingClientRect: () => rect(box),
      }
    },
  }
  const getComputedStyle = (d: { fake: FakeEl }) => {
    trace.styled.add(d.fake.attrs.id ?? d.fake.tagName)
    return d.fake.style
  }
  // The scan's value stays in the page: an array of the description, then the elements.
  let scanned: [string, ...{ fake: FakeEl }[]] | null = null
  const session = {
    Runtime: {
      evaluate: async ({ expression }: { expression: string }) => {
        scanned = new Function(
          'document',
          'getComputedStyle',
          'NodeFilter',
          `return ${expression}`,
        )(document, getComputedStyle, { SHOW_TEXT: 4 })
        return { result: scanned ? { objectId: 'scan' } : {} }
      },
      getProperties: async () => ({
        result: (scanned ?? []).map((item, i) => ({
          name: String(i),
          value:
            typeof item === 'string'
              ? { type: 'string', value: item }
              : { type: 'object', objectId: String(all.indexOf(item.fake)) },
        })),
      }),
      releaseObjectGroup: async () => ({}),
    },
    DOM: {
      describeNode: async ({ objectId }: { objectId: string }) => ({
        node: { backendNodeId: Number(objectId) },
      }),
    },
  } as unknown as ProtocolApi
  const hits = await findCursorHits(session)
  const words: Record<string, string> = {}
  for (const [index, reasons] of hits) {
    const id = all[index]?.attrs.id ?? String(index)
    words[id] = reasons.text ?? ''
  }
  return words
}

describe('the words a user sees on a clickable element', () => {
  const pointer = { cursor: 'pointer' }

  test('hidden words, aria-hidden icons and a nested link are left out', async () => {
    const body = el(
      'body',
      {},
      el(
        'div',
        { ...pointer, attrs: { id: 'cart' } },
        'Add to cart',
        el('span', { attrs: { 'aria-hidden': 'true' } }, 'shopping_cart'),
        el('span', { hidden: true }, 'Secret'),
      ),
      el(
        'div',
        { ...pointer, attrs: { id: 'more' } },
        el('a', {}, 'Help'),
        'More',
      ),
    )
    expect(await scanWords(body)).toEqual({ cart: 'Add to cart', more: 'More' })
  })

  test('digits a box inside the target clips away are left out', async () => {
    const window = { left: 0, top: 0, width: 10, height: 20 }
    const body = el(
      'body',
      {},
      el(
        'div',
        { ...pointer, attrs: { id: 'buy' } },
        'Buy now at',
        el(
          'span',
          { overflow: 'hidden', box: window },
          ['0', { left: 0, top: 0, width: 10, height: 20 }],
          ['1', { left: 0, top: 20, width: 10, height: 20 }],
          ['2', { left: 0, top: 40, width: 10, height: 20 }],
        ),
      ),
    )
    expect(await scanWords(body)).toEqual({ buy: 'Buy now at 0' })
  })

  test('a title cut short with an ellipsis still reads', async () => {
    const body = el(
      'body',
      {},
      el(
        'div',
        { ...pointer, attrs: { id: 'card' } },
        el('div', { overflow: 'hidden', ellipsis: true, box: BOX }, [
          'A very long product title',
          { ...BOX, width: 400 },
        ]),
        '$19.99',
      ),
    )
    expect(await scanWords(body)).toEqual({
      card: 'A very long product title $19.99',
    })
  })

  test('clipped words name a target that has no others', async () => {
    const body = el(
      'body',
      {},
      el(
        'div',
        { ...pointer, attrs: { id: 'close' } },
        el(
          'span',
          { overflow: 'hidden', box: { left: 0, top: 0, width: 1, height: 1 } },
          ['Close dialog', { left: 0, top: 0, width: 80, height: 16 }],
        ),
      ),
    )
    expect(await scanWords(body)).toEqual({ close: 'Close dialog' })
  })

  test('a nested target keeps its own words; long words are cut at 100', async () => {
    const long = 'word '.repeat(40).trim()
    const body = el(
      'body',
      {},
      el(
        'div',
        { ...pointer, attrs: { id: 'outer', onclick: '' } },
        'Outer',
        el('div', { ...pointer, attrs: { id: 'inner', onclick: '' } }, 'Inner'),
      ),
      el('div', { ...pointer, attrs: { id: 'long' } }, long),
    )
    expect(await scanWords(body)).toEqual({
      outer: 'Outer',
      inner: 'Inner',
      long: `${long.slice(0, 100).trim()}…`,
    })
  })
})

describe('what the scan costs the page', () => {
  const pointer = { cursor: 'pointer' }

  test('a display:none subtree is skipped whole; what follows it is still scanned', async () => {
    const body = el(
      'body',
      {},
      el('div', { ...pointer, attrs: { id: 'before' } }, 'Before'),
      el(
        'div',
        { display: 'none', attrs: { id: 'drawer' } },
        el(
          'div',
          { attrs: { id: 'group' } },
          el('div', { ...pointer, attrs: { id: 'option' } }, 'Option'),
        ),
        el('div', { ...pointer, attrs: { id: 'apply' } }, 'Apply'),
      ),
      el('div', { ...pointer, attrs: { id: 'after' } }, 'After'),
    )
    const trace = { styled: new Set<string>(), writes: 0 }
    expect(await scanWords(body, trace)).toEqual({
      before: 'Before',
      after: 'After',
    })
    // The closed drawer's own style is read once; nothing inside it is.
    expect(trace.styled.has('drawer')).toBe(true)
    for (const inside of ['group', 'option', 'apply']) {
      expect(trace.styled.has(inside)).toBe(false)
    }
  })

  test('writes nothing into the page', async () => {
    const body = el(
      'body',
      {},
      el('div', { ...pointer, attrs: { id: 'a' } }, 'A'),
      el('div', { ...pointer, attrs: { id: 'b', tabindex: '0' } }, 'B'),
    )
    const trace = { styled: new Set<string>(), writes: 0 }
    expect(await scanWords(body, trace)).toEqual({ a: 'A', b: 'B' })
    expect(trace.writes).toBe(0)
    expect(elements(body).map((e) => Object.keys(e.attrs))).toEqual([
      ['id'],
      ['id', 'tabindex'],
    ])
  })
})
