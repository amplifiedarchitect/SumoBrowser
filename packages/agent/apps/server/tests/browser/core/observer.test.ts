import { describe, expect, test } from 'bun:test'
import { setRemoteBatch } from '@sumo/browser-core/core/batch'
import type { FrameRegistry } from '@sumo/browser-core/core/observer/frames'
import { Observer } from '@sumo/browser-core/core/observer/observer'
import type { PageManager, PageSession } from '@sumo/browser-core/core/pages'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'

type HarnessOptions = {
  frameTreeUrl?: string
  frameTreeFragment?: string
  frameTreeError?: Error
  refreshedUrl?: string
  refreshError?: Error
}

function createObserverHarness(opts: HarnessOptions = {}) {
  const runtimeExpressions: string[] = []
  let frameTreeCalls = 0
  let refreshCalls = 0

  const session = {
    Page: {
      getFrameTree: async () => {
        frameTreeCalls++
        if (opts.frameTreeError) throw opts.frameTreeError
        return {
          frameTree: {
            frame: {
              id: 'main',
              loaderId: 'loader',
              url: opts.frameTreeUrl ?? 'https://frame.example/',
              urlFragment: opts.frameTreeFragment,
              domainAndRegistry: '',
              securityOrigin: '',
              mimeType: 'text/html',
              secureContextType: 'Secure',
              crossOriginIsolatedContextType: 'NotIsolated',
              gatedAPIFeatures: [],
            },
          },
        }
      },
    },
    Runtime: {
      evaluate: async ({ expression }: { expression: string }) => {
        runtimeExpressions.push(expression)
        if (expression === 'location.href') {
          return { result: { value: 'https://runtime.example/' } }
        }
        return { result: { value: [] } }
      },
    },
    Accessibility: {
      getFullAXTree: async () => ({
        nodes: [
          {
            nodeId: 'root',
            role: { type: 'role', value: 'RootWebArea' },
            childIds: ['button'],
          },
          {
            nodeId: 'button',
            role: { type: 'role', value: 'button' },
            name: { type: 'computedString', value: 'Save' },
            backendDOMNodeId: 42,
          },
        ],
      }),
    },
  } as unknown as ProtocolApi

  const pages = {
    getSession: async (): Promise<PageSession> => ({
      targetId: 'target-1',
      session,
      url: 'https://cached.example/',
    }),
    refresh: async () => {
      refreshCalls++
      if (opts.refreshError) throw opts.refreshError
      if (opts.refreshedUrl === undefined) return undefined
      return { url: opts.refreshedUrl }
    },
  } as unknown as PageManager

  const frames = {
    resolveFrameTarget: () => ({ session, axParams: {} }),
  } as unknown as FrameRegistry

  return {
    observer: new Observer(pages, frames, 1),
    get frameTreeCalls() {
      return frameTreeCalls
    },
    get refreshCalls() {
      return refreshCalls
    },
    runtimeExpressions,
  }
}

describe('Observer URL lookup', () => {
  test('reads the main-frame URL through Page.getFrameTree without location.href evaluation', async () => {
    const harness = createObserverHarness({
      frameTreeUrl: 'https://frame.example/path',
      refreshedUrl: 'https://registry.example/',
    })

    const snapshot = await harness.observer.snapshot()

    expect(snapshot.url).toBe('https://frame.example/path')
    expect(harness.frameTreeCalls).toBe(2)
    expect(harness.refreshCalls).toBe(0)
    expect(harness.runtimeExpressions).not.toContain('location.href')
  })

  test('preserves URL fragments from frame tree metadata', async () => {
    const harness = createObserverHarness({
      frameTreeUrl: 'https://frame.example/path',
      frameTreeFragment: '#section',
    })

    const snapshot = await harness.observer.snapshot()

    expect(snapshot.url).toBe('https://frame.example/path#section')
    expect(harness.runtimeExpressions).not.toContain('location.href')
  })

  test('falls back to the refreshed tab registry URL when frame tree URL lookup fails', async () => {
    const harness = createObserverHarness({
      frameTreeError: new Error('detached target'),
      refreshedUrl: 'https://registry.example/current',
    })

    const snapshot = await harness.observer.snapshot()

    expect(snapshot.url).toBe('https://registry.example/current')
    expect(harness.frameTreeCalls).toBe(2)
    expect(harness.refreshCalls).toBe(2)
    expect(harness.runtimeExpressions).not.toContain('location.href')
  })

  test('returns unknown when frame tree and tab registry fallbacks both fail', async () => {
    const harness = createObserverHarness({
      frameTreeError: new Error('detached target'),
      refreshError: new Error('registry unavailable'),
    })

    const snapshot = await harness.observer.snapshot()

    expect(snapshot.url).toBe('unknown')
    expect(harness.frameTreeCalls).toBe(2)
    expect(harness.refreshCalls).toBe(2)
    expect(harness.runtimeExpressions).not.toContain('location.href')
  })
})

describe('Observer round trips (latency)', () => {
  test('sends the frame-tree read first, with the AX tree and cursor hits beside it', async () => {
    const sent: string[] = []
    let releaseFirstRead: () => void = () => {}
    const firstRead = new Promise<void>((resolve) => {
      releaseFirstRead = resolve
    })
    let releaseTreeRead: () => void = () => {}
    const treeRead = new Promise<void>((resolve) => {
      releaseTreeRead = resolve
    })
    let frameTreeCalls = 0
    const session = {
      Page: {
        getFrameTree: async () => {
          frameTreeCalls++
          sent.push(`frameTree${frameTreeCalls}`)
          if (frameTreeCalls === 1) await firstRead
          return {
            frameTree: {
              frame: { id: 'main', loaderId: 'l', url: 'https://a.example/' },
            },
          }
        },
      },
      Runtime: {
        evaluate: async () => {
          sent.push('cursorHits')
          return { result: { value: [] } }
        },
      },
      Accessibility: {
        getFullAXTree: async () => {
          sent.push('axTree')
          await treeRead
          return {
            nodes: [
              { nodeId: 'root', role: { type: 'role', value: 'RootWebArea' } },
            ],
          }
        },
      },
    } as unknown as ProtocolApi
    const pages = {
      getSession: async () => ({ targetId: 't', session, url: '' }),
      refresh: async () => undefined,
    } as unknown as PageManager
    const frames = {
      resolveFrameTarget: () => ({ session, axParams: {} }),
    } as unknown as FrameRegistry

    const snapshot = new Observer(pages, frames, 1).snapshot()
    await new Promise((resolve) => setTimeout(resolve, 0))
    // All three are out before the first frame-tree read has answered.
    expect(sent).toEqual(['frameTree1', 'axTree', 'cursorHits'])

    // The closing read comes only after the tree it guards has answered, and then at once:
    // it does not wait for the first read, nor for the ids of the scan's elements.
    releaseTreeRead()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sent).toEqual(['frameTree1', 'axTree', 'cursorHits', 'frameTree2'])

    releaseFirstRead()
    const result = await snapshot
    expect(result.url).toBe('https://a.example/')
    expect(sent).toEqual(['frameTree1', 'axTree', 'cursorHits', 'frameTree2'])
  })

  test('a browser at the far end of a link: the tree, the scan and the closing read in one batch', async () => {
    const sent: string[] = []
    const frameTree = {
      frame: { id: 'main', loaderId: 'l', url: 'https://a.example/' },
    }
    const session = {
      Page: {
        getFrameTree: async () => {
          sent.push('frameTree')
          return { frameTree }
        },
      },
      Runtime: { releaseObjectGroup: async () => ({}) },
    } as unknown as ProtocolApi
    setRemoteBatch(session, async (steps) => {
      sent.push(`batch:${steps.map((step) => step.method).join(',')}`)
      return [
        {
          result: {
            nodes: [
              {
                nodeId: 'root',
                role: { type: 'role', value: 'RootWebArea' },
                childIds: ['plain'],
              },
              {
                nodeId: 'plain',
                role: { type: 'role', value: 'generic' },
                backendDOMNodeId: 9,
              },
            ],
          },
        },
        { result: { result: { objectId: 'list' } } },
        {
          result: {
            result: [
              {
                name: '0',
                value: {
                  value: JSON.stringify([
                    { reasons: ['cursor:pointer'], text: 'Add to cart' },
                  ]),
                },
              },
              { name: '1', value: { objectId: 'el' } },
            ],
          },
        },
        {
          items: [
            { error: { message: 'not sent' } },
            { result: { node: { backendNodeId: 9 } } },
          ],
        },
        { result: { frameTree } },
      ]
    })
    const pages = {
      getSession: async () => ({ targetId: 't', session, url: '' }),
      refresh: async () => undefined,
    } as unknown as PageManager
    const frames = {
      resolveFrameTarget: () => ({ session, axParams: {} }),
    } as unknown as FrameRegistry

    const result = await new Observer(pages, frames, 1).snapshot()
    // One read beside the batch, and no closing read after it: the batch's own is used.
    expect(sent).toEqual([
      'frameTree',
      'batch:Accessibility.getFullAXTree,Runtime.evaluate,Runtime.getProperties,DOM.describeNode,Page.getFrameTree',
    ])
    expect(result.url).toBe('https://a.example/')
    expect(result.text).toContain('Add to cart')
  })
})
