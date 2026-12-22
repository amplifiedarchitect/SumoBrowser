import { describe, expect, test } from 'bun:test'
import type { AXNode } from './ax-types'
import { RefMap } from './refs'
import { type CursorHit, renderSnapshot } from './render'

function ax(
  nodeId: string,
  role: string,
  opts: Partial<AXNode> & { children?: string[] } = {},
): AXNode {
  const { children, ...rest } = opts
  return {
    nodeId,
    role: { type: 'role', value: role },
    childIds: children,
    ...rest,
  }
}

function name(value: string): AXNode['name'] {
  return { type: 'computedString', value }
}

describe('renderSnapshot', () => {
  test('a ticked box, a ticked radio and a pressed toggle say so', () => {
    const tri = (value: string) => ({ type: 'tristate', value }) as never
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2', '3', '4', '5', '6', '7'] }),
      ax('2', 'checkbox', {
        name: name('DDR4 3200'),
        backendDOMNodeId: 102,
        properties: [{ name: 'checked', value: tri('true') }],
      }),
      ax('3', 'checkbox', {
        name: name('DDR4 2666'),
        backendDOMNodeId: 103,
        properties: [{ name: 'checked', value: tri('false') }],
      }),
      ax('4', 'checkbox', {
        name: name('16GB per Module'),
        backendDOMNodeId: 104,
        properties: [{ name: 'checked', value: tri('mixed') }],
      }),
      ax('5', 'radio', {
        name: name('Featured'),
        backendDOMNodeId: 105,
        properties: [{ name: 'checked', value: tri('true') }],
      }),
      ax('6', 'button', {
        name: name('Bold'),
        backendDOMNodeId: 106,
        properties: [{ name: 'pressed', value: tri('true') }],
      }),
      ax('7', 'button', {
        name: name('Italic'),
        backendDOMNodeId: 107,
        properties: [{ name: 'pressed', value: tri('false') }],
      }),
    ]
    const { text } = renderSnapshot(nodes, { refs: new RefMap() })
    expect(text).toContain('checkbox "DDR4 3200" [checked]')
    expect(text).toMatch(/checkbox "DDR4 2666" \[ref=e\d+\]/)
    expect(text).toContain('checkbox "16GB per Module" [indeterminate]')
    expect(text).toContain('radio "Featured" [checked]')
    expect(text).toContain('button "Bold" [pressed]')
    expect(text).toMatch(/button "Italic" \[ref=e\d+\]/)
  })

  test('renders semantic tree with refs only on actionable nodes', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2', '6'] }),
      ax('2', 'navigation', { children: ['3'] }),
      ax('3', 'link', { name: name('Home'), backendDOMNodeId: 101 }),
      ax('6', 'main', { children: ['7', '8', '9'] }),
      ax('7', 'heading', {
        name: name('Results'),
        backendDOMNodeId: 110,
        properties: [{ name: 'level', value: { type: 'integer', value: 1 } }],
      }),
      ax('8', 'button', {
        name: name('Load more'),
        backendDOMNodeId: 111,
        properties: [
          { name: 'disabled', value: { type: 'boolean', value: true } },
        ],
      }),
      ax('9', 'generic', { children: ['10'] }),
      ax('10', 'textbox', {
        name: name('Search'),
        backendDOMNodeId: 112,
        value: { type: 'string', value: 'abc' },
      }),
    ]

    const out = renderSnapshot(nodes, { refs: new RefMap() })

    expect(out.text).toBe(
      [
        '- navigation',
        '  - link "Home" [ref=e1]',
        '- main',
        '  - heading "Results" [level=1]',
        '  - button "Load more" [disabled] [ref=e2]',
        '  - textbox "Search" [ref=e3]: "abc"',
      ].join('\n'),
    )
  })

  test('drops unnamed generic wrappers, lifting children to parent depth', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'generic', { children: ['3'] }),
      ax('3', 'button', { name: name('Go'), backendDOMNodeId: 5 }),
    ]
    expect(renderSnapshot(nodes, { refs: new RefMap() }).text).toBe(
      '- button "Go" [ref=e1]',
    )
  })

  test('mints distinct nth for duplicate role+name within a frame', () => {
    const refs = new RefMap()
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2', '3'] }),
      ax('2', 'button', { name: name('OK'), backendDOMNodeId: 1 }),
      ax('3', 'button', { name: name('OK'), backendDOMNodeId: 2 }),
    ]
    renderSnapshot(nodes, { refs })

    expect(refs.get('e1')).toMatchObject({
      backendNodeId: 1,
      nth: 0,
      name: 'OK',
    })
    expect(refs.get('e2')).toMatchObject({
      backendNodeId: 2,
      nth: 1,
      name: 'OK',
    })
  })

  test('reuses refs for same-document backend nodes after insertion', () => {
    const refs = new RefMap()
    const before: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2', '3'] }),
      ax('2', 'button', { name: name('A'), backendDOMNodeId: 1 }),
      ax('3', 'link', { name: name('B'), backendDOMNodeId: 2 }),
    ]
    const after: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['4', '2', '3'] }),
      ax('4', 'button', { name: name('X'), backendDOMNodeId: 3 }),
      ax('2', 'button', { name: name('A'), backendDOMNodeId: 1 }),
      ax('3', 'link', { name: name('B'), backendDOMNodeId: 2 }),
    ]

    const first = renderSnapshot(before, {
      refs,
      documentId: 'main:loader-1',
    })
    refs.beginSnapshot()
    const second = renderSnapshot(after, {
      refs,
      documentId: 'main:loader-1',
    })

    expect(first.text).toBe('- button "A" [ref=e1]\n- link "B" [ref=e2]')
    expect(second.text).toBe(
      [
        '- button "X" [ref=e3]',
        '- button "A" [ref=e1]',
        '- link "B" [ref=e2]',
      ].join('\n'),
    )
  })

  test('marks cursor-augmented non-ARIA nodes actionable', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'generic', { name: name('Fake button'), backendDOMNodeId: 42 }),
    ]
    const out = renderSnapshot(nodes, {
      refs: new RefMap(),
      cursorHits: new Map([[42, ['onclick']]]),
    })
    expect(out.text).toBe('- generic "Fake button" [ref=e1] [cursor=pointer]')
  })

  test('marks a draggable item (sortable list, drag handle) with a ref', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'generic', { name: name('Drag me'), backendDOMNodeId: 43 }),
    ]
    const out = renderSnapshot(nodes, {
      refs: new RefMap(),
      cursorHits: new Map([[43, ['draggable']]]),
    })
    expect(out.text).toBe('- generic "Drag me" [ref=e1] [draggable]')
  })

  test('escapes quotes in names', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'button', { name: name('Say "hi"'), backendDOMNodeId: 1 }),
    ]
    expect(renderSnapshot(nodes, { refs: new RefMap() }).text).toBe(
      '- button "Say \\"hi\\"" [ref=e1]',
    )
  })

  test('reports iframe nodes as stitch points and does not ref them', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2', '3'] }),
      ax('2', 'button', { name: name('Outer'), backendDOMNodeId: 7 }),
      ax('3', 'Iframe', { backendDOMNodeId: 8 }),
    ]
    const out = renderSnapshot(nodes, { refs: new RefMap() })

    expect(out.text).toBe('- button "Outer" [ref=e1]\n- iframe')
    expect(out.iframes).toEqual([{ backendNodeId: 8, lineIndex: 1, depth: 0 }])
  })

  test('honours baseDepth for spliced child frames', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'button', { name: name('Inner'), backendDOMNodeId: 1 }),
    ]
    expect(
      renderSnapshot(nodes, { refs: new RefMap(), baseDepth: 2 }).text,
    ).toBe('    - button "Inner" [ref=e1]')
  })

  test('keeps a nameless generic when it is cursor-interactive', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'generic', { backendDOMNodeId: 9 }),
    ]
    const out = renderSnapshot(nodes, {
      refs: new RefMap(),
      cursorHits: new Map([[9, ['cursor:pointer']]]),
    })
    expect(out.text).toBe('- generic [ref=e1] [cursor=pointer]')
  })
})

describe('link urls', () => {
  function urlProp(value: string): AXNode['properties'] {
    return [{ name: 'url', value: { type: 'string', value } }]
  }

  function page(pageUrl: string, links: Array<[string, string]>): AXNode[] {
    return [
      ax('1', 'RootWebArea', {
        properties: urlProp(pageUrl),
        children: links.map((_, i) => String(i + 2)),
      }),
      ...links.map(([label, url], i) =>
        ax(String(i + 2), 'link', {
          name: name(label),
          backendDOMNodeId: 100 + i,
          properties: urlProp(url),
        }),
      ),
    ]
  }

  test('each link shows where it goes; same-origin links as their path', () => {
    const nodes = page('https://news.example/news?p=2', [
      ['new', 'https://news.example/newest'],
      ['item', 'https://news.example/item?id=42#c7'],
      ['home', 'https://news.example/'],
      ['docs', 'https://docs.example/start'],
    ])
    expect(renderSnapshot(nodes, { refs: new RefMap() }).text).toBe(
      [
        '- link "new" [url="/newest"] [ref=e1]',
        '- link "item" [url="/item?id=42#c7"] [ref=e2]',
        '- link "home" [url="/"] [ref=e3]',
        '- link "docs" [url="https://docs.example/start"] [ref=e4]',
      ].join('\n'),
    )
  })

  test('another scheme, port or kind of link keeps its whole url', () => {
    const nodes = page('https://news.example/', [
      ['insecure', 'http://news.example/newest'],
      ['port', 'https://news.example:8443/newest'],
      ['mail', 'mailto:team@news.example'],
      ['script', 'javascript:void(0)'],
      ['odd', 'https://news.example//other.example/x'],
    ])
    expect(renderSnapshot(nodes, { refs: new RefMap() }).text).toBe(
      [
        '- link "insecure" [url="http://news.example/newest"] [ref=e1]',
        '- link "port" [url="https://news.example:8443/newest"] [ref=e2]',
        '- link "mail" [url="mailto:team@news.example"] [ref=e3]',
        '- link "script" [url="javascript:void(0)"] [ref=e4]',
        '- link "odd" [url="https://news.example//other.example/x"] [ref=e5]',
      ].join('\n'),
    )
  })

  test("a child frame's links stay whole", () => {
    const nodes = page('https://news.example/', [
      ['new', 'https://news.example/newest'],
    ])
    expect(
      renderSnapshot(nodes, { refs: new RefMap(), frameId: 'frame-2' }).text,
    ).toBe('- link "new" [url="https://news.example/newest"] [ref=e1]')
  })

  test('quotes in a url are escaped, a very long url is cut', () => {
    const long = `https://other.example/${'a'.repeat(400)}`
    const nodes = page('https://news.example/', [
      ['quoted', 'https://news.example/s?q="a b"'],
      ['long', long],
    ])
    const lines = renderSnapshot(nodes, { refs: new RefMap() }).text.split('\n')
    expect(lines[0]).toBe('- link "quoted" [url="/s?q=\\"a b\\""] [ref=e1]')
    expect(lines[1]).toBe(
      `- link "long" [url="${long.slice(0, 300)}…"] [ref=e2]`,
    )
  })

  test('a link with no url, and a page with none, render as before', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'link', { name: name('B'), backendDOMNodeId: 2 }),
    ]
    expect(renderSnapshot(nodes, { refs: new RefMap() }).text).toBe(
      '- link "B" [ref=e1]',
    )
  })
})

describe('nameless clickable elements', () => {
  function hit(text?: string): CursorHit {
    const reasons: CursorHit = ['cursor:pointer']
    if (text !== undefined) reasons.text = text
    return reasons
  }

  test('show the words a user sees on them; the ref keeps the empty name', () => {
    const refs = new RefMap()
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2', '3'] }),
      ax('2', 'generic', { backendDOMNodeId: 9 }),
      ax('3', 'generic', { backendDOMNodeId: 10 }),
    ]
    const out = renderSnapshot(nodes, {
      refs,
      cursorHits: new Map([
        [9, hit('Add to cart')],
        [10, hit('Buy now')],
      ]),
    })
    expect(out.text).toBe(
      [
        '- generic "Add to cart" [ref=e1] [cursor=pointer]',
        '- generic "Buy now" [ref=e2] [cursor=pointer]',
      ].join('\n'),
    )
    expect(refs.get('e1')?.name).toBe('')
  })

  test('with no words from the page scan, the text under them is used, not a nested target’s', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'generic', {
        backendDOMNodeId: 1,
        children: ['3', '5', '7', '9'],
      }),
      ax('3', 'generic', { children: ['4'] }),
      ax('4', 'StaticText', { name: name('Sort  by') }),
      ax('5', 'generic', { backendDOMNodeId: 2, children: ['6'] }),
      ax('6', 'StaticText', { name: name('Price: Low to High') }),
      ax('7', 'link', {
        name: name('Help'),
        backendDOMNodeId: 3,
        children: ['8'],
      }),
      ax('8', 'StaticText', { name: name('Help') }),
      ax('9', 'StaticText', { name: name('icon'), ignored: true }),
    ]
    const out = renderSnapshot(nodes, {
      refs: new RefMap(),
      cursorHits: new Map([
        [1, hit()],
        [2, hit()],
      ]),
    })
    expect(out.text).toBe(
      [
        '- generic "Sort by" [ref=e1] [cursor=pointer]',
        '  - generic "Price: Low to High" [ref=e2] [cursor=pointer]',
        '  - link "Help" [ref=e3]',
      ].join('\n'),
    )
  })

  test('a long label is cut at 100 characters', () => {
    const long = 'word '.repeat(40).trim()
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2'] }),
      ax('2', 'generic', { backendDOMNodeId: 1, children: ['3'] }),
      ax('3', 'StaticText', { name: name(long) }),
    ]
    const out = renderSnapshot(nodes, {
      refs: new RefMap(),
      cursorHits: new Map([[1, hit()]]),
    })
    expect(out.text).toBe(
      `- generic "${long.slice(0, 100).trim()}…" [ref=e1] [cursor=pointer]`,
    )
  })

  test('a name, an interactive role, or no words leave the line as before', () => {
    const nodes: AXNode[] = [
      ax('1', 'RootWebArea', { children: ['2', '3', '4'] }),
      ax('2', 'generic', { name: name('Menu'), backendDOMNodeId: 1 }),
      ax('3', 'textbox', { backendDOMNodeId: 2 }),
      ax('4', 'generic', { backendDOMNodeId: 3 }),
    ]
    const out = renderSnapshot(nodes, {
      refs: new RefMap(),
      cursorHits: new Map([
        [1, hit('Other words')],
        [2, hit('Draft')],
        [3, hit('')],
      ]),
    })
    expect(out.text).toBe(
      [
        '- generic "Menu" [ref=e1] [cursor=pointer]',
        '- textbox [ref=e2] [cursor=pointer]',
        '- generic [ref=e3] [cursor=pointer]',
      ].join('\n'),
    )
  })
})
