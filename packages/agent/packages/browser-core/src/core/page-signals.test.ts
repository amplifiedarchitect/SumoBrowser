import { describe, expect, it } from 'bun:test'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import type { CdpConnection } from './connection'
import { describeDialog, PageSignals } from './page-signals'
import { PageManager } from './pages'

type Handler = (params: Record<string, unknown>) => void

/** A page session whose Page events the test fires by hand. */
function fakeSession() {
  const handlers = new Map<string, Set<Handler>>()
  const session = {
    Page: {
      on: (event: string, handler: Handler) => {
        let set = handlers.get(event)
        if (!set) {
          set = new Set()
          handlers.set(event, set)
        }
        set.add(handler)
        return () => set?.delete(handler)
      },
    },
  } as unknown as ProtocolApi
  const fire = (event: string, params: Record<string, unknown> = {}) => {
    for (const handler of handlers.get(event) ?? []) handler(params)
  }
  return { session, fire, handlers }
}

describe('PageSignals', () => {
  it('tracks a dialog from opening to closed', () => {
    const signals = new PageSignals()
    const { session, fire } = fakeSession()
    signals.watch(1, session, 'main')
    expect(signals.dialog(1)).toBeNull()
    fire('javascriptDialogOpening', {
      type: 'confirm',
      message: 'Delete this item?',
      url: 'https://shop.example/cart',
    })
    expect(signals.dialog(1)).toEqual({
      type: 'confirm',
      message: 'Delete this item?',
      url: 'https://shop.example/cart',
    })
    fire('javascriptDialogClosed', { result: true })
    expect(signals.dialog(1)).toBeNull()
  })

  it('counts main-frame navigations only', () => {
    const signals = new PageSignals()
    const { session, fire } = fakeSession()
    signals.watch(1, session, 'main')
    const mark = signals.mark(1)
    fire('frameStartedLoading', { frameId: 'child-iframe' })
    expect(signals.navigatedSince(1, mark)).toBe(false)
    fire('frameStartedNavigating', { frameId: 'main' })
    expect(signals.navigatedSince(1, mark)).toBe(true)
    expect(signals.loadedSince(1, mark)).toBe(false)
    fire('domContentEventFired')
    expect(signals.loadedSince(1, mark)).toBe(true)
  })

  it('wakes a waiter on the event, and times out without one', async () => {
    const signals = new PageSignals()
    const { session, fire } = fakeSession()
    signals.watch(1, session, 'main')
    const mark = signals.mark(1)
    const waiting = signals.waitFor(1, () => signals.loadedSince(1, mark), 5000)
    fire('domContentEventFired')
    expect(await waiting).toBe(true)
    expect(
      await signals.waitFor(1, () => signals.navigatedSince(1, mark), 20),
    ).toBe(false)
  })

  it('resolves nextDialog when one opens, and forget unsubscribes', async () => {
    const signals = new PageSignals()
    const { session, fire, handlers } = fakeSession()
    signals.watch(1, session, 'main')
    const next = signals.nextDialog(1)
    fire('javascriptDialogOpening', {
      type: 'alert',
      message: 'Saved',
      url: 'https://a.example',
    })
    expect((await next.promise).message).toBe('Saved')
    signals.forget(1)
    expect([...handlers.values()].every((set) => set.size === 0)).toBe(true)
    expect(signals.dialog(1)).toBeNull()
  })

  it('tells the model how to answer', () => {
    expect(
      describeDialog(3, {
        type: 'prompt',
        message: 'Your name?',
        url: 'https://a.example',
        defaultPrompt: '',
      }),
    ).toContain('dialog_accept')
  })
})

describe('PageManager sessions', () => {
  function browserWith(opts: { failFirstEvaluate?: boolean } = {}) {
    let attaches = 0
    const emulated: string[] = []
    let failNext = opts.failFirstEvaluate ?? false
    const session = (sessionId: string) =>
      ({
        Page: { enable: async () => ({}), on: () => () => {} },
        DOM: { enable: async () => ({}) },
        Runtime: {
          enable: async () => ({}),
          evaluate: async () => {
            if (failNext) {
              failNext = false
              throw new Error(`No session with given id: ${sessionId}`)
            }
            return { result: { value: sessionId } }
          },
        },
        Accessibility: { enable: async () => ({}) },
        Emulation: {
          setFocusEmulationEnabled: async (params: { enabled: boolean }) => {
            emulated.push(params.enabled ? sessionId : `${sessionId} off`)
            return {}
          },
        },
      }) as unknown as ProtocolApi
    const tabInfo = (targetId: string, tabId: number) => ({
      targetId,
      tabId,
      url: 'https://a.example',
      title: targetId,
      isActive: false,
      isLoading: false,
      loadProgress: 1,
      isPinned: false,
    })
    const cdp = {
      Browser: {
        getTabs: async () => ({
          tabs: [tabInfo('user-tab', 7), tabInfo('agent-tab', 8)],
        }),
        createTab: async () => ({ tab: tabInfo('agent-tab', 8) }),
        getTabInfo: async ({ tabId }: { tabId: number }) => ({
          tab: tabInfo(tabId === 8 ? 'agent-tab' : 'user-tab', tabId),
        }),
      },
      Target: {
        attachToTarget: async () => ({ sessionId: `s${++attaches}` }),
      },
      session,
      connectionEpoch: () => 1,
      isConnected: () => true,
    } as unknown as CdpConnection
    return { cdp, emulated, attaches: () => attaches }
  }

  it('forgets a session Chromium refuses as gone, so the next call re-attaches', async () => {
    const { cdp, attaches } = browserWith({ failFirstEvaluate: true })
    const pages = new PageManager(cdp)
    await pages.list()
    const first = await pages.getSession(1)
    expect(attaches()).toBe(1)
    await expect(
      first.session.Runtime.evaluate({ expression: '1' }),
    ).rejects.toThrow('No session with given id')
    const second = await pages.getSession(1)
    expect(attaches()).toBe(2)
    expect(second.sessionId).toBe('s2')
    expect(
      (await second.session.Runtime.evaluate({ expression: '1' })).result
        ?.value,
    ).toBe('s2')
  })

  it('keeps one handle per session, so callers comparing sessions match', async () => {
    const { cdp } = browserWith()
    const pages = new PageManager(cdp)
    await pages.list()
    const a = await pages.getSession(1)
    const b = await pages.getSession(1)
    expect(a.session).toBe(b.session)
    expect(pages.getAttachedSession(1)).toBe(a.session)
  })

  it('turns on focus emulation for tabs the agent opened, never for the user tabs', async () => {
    const { cdp, emulated } = browserWith()
    const pages = new PageManager(cdp)
    await pages.list()
    await pages.getSession(1) // the user's tab
    expect(emulated).toEqual([])
    const agentPage = await pages.newPage('https://a.example')
    const { sessionId } = await pages.getSession(agentPage)
    expect(emulated).toEqual([sessionId])
  })

  it('keeps every page a run uses working while hidden, until the run ends', async () => {
    const { cdp, emulated } = browserWith()
    const pages = new PageManager(cdp)
    await pages.list()
    await pages.getSession(1) // the user's tab, before the run
    pages.startRun()
    expect(emulated).toEqual([])
    const { sessionId } = await pages.getSession(1)
    await pages.getSession(1)
    expect(emulated).toEqual([sessionId])
    await pages.endRun()
    expect(emulated).toEqual([sessionId, `${sessionId} off`])
    await pages.getSession(1)
    expect(emulated).toHaveLength(2)
  })

  it('closes a tab whose open failed instead of leaving it behind', async () => {
    const closed: number[] = []
    const cdp = {
      Browser: {
        createTab: async () => ({ tab: { tabId: 9, targetId: 't9' } }),
        getTabInfo: async () => {
          throw new Error('No tab with given id')
        },
        closeTab: async ({ tabId }: { tabId: number }) => {
          closed.push(tabId)
          return {}
        },
      },
      connectionEpoch: () => 1,
      isConnected: () => true,
    } as unknown as CdpConnection
    const pages = new PageManager(cdp)
    await expect(pages.newPage('https://a.example')).rejects.toThrow(
      'not found after creation',
    )
    expect(closed).toEqual([9])
  }, 10_000)
})
