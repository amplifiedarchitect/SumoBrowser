import { describe, expect, it } from 'bun:test'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { PageSignals } from './page-signals'
import {
  ACTION_MIN_MS,
  NAVIGATED_SETTLE_MS,
  SLOW_NAVIGATION_HOLD_MS,
  settleAfterAction,
  waitForDomQuiet,
} from './settle'

type Handler = (params: Record<string, unknown>) => void

function fakePage(
  opts: { quiet?: boolean; worldFails?: boolean; hold?: boolean } = {},
) {
  const handlers = new Map<string, Set<Handler>>()
  const evaluated: Array<Record<string, unknown>> = []
  const session = {
    Page: {
      on: (event: string, handler: Handler) => {
        const set = handlers.get(event) ?? new Set<Handler>()
        handlers.set(event, set)
        set.add(handler)
        return () => set.delete(handler)
      },
      createIsolatedWorld: async () => {
        if (opts.worldFails) throw new Error('No frame with given id')
        return { executionContextId: 77 }
      },
    },
    Runtime: {
      evaluate: async (params: Record<string, unknown>) => {
        evaluated.push(params)
        // hold: a page that never goes quiet (the answer never comes).
        if (opts.hold) await new Promise(() => {})
        return { result: { value: opts.quiet ?? true } }
      },
    },
  } as unknown as ProtocolApi
  const fire = (event: string, params: Record<string, unknown> = {}) => {
    for (const handler of handlers.get(event) ?? []) handler(params)
  }
  return { session, fire, evaluated }
}

describe('settle', () => {
  it('reads DOM quiet in an isolated world, never the page world', async () => {
    const { session, evaluated } = fakePage()
    expect(await waitForDomQuiet(session, 'main')).toBe(true)
    expect(evaluated[0]?.contextId).toBe(77)
    expect(String(evaluated[0]?.expression)).toContain('MutationObserver')
  })

  it('gives up quietly when the world cannot be made (the page still gets read)', async () => {
    const { session } = fakePage({ worldFails: true })
    expect(await waitForDomQuiet(session, 'main')).toBe(false)
  })

  it('an action waits at least ACTION_MIN_MS, so a fetch-then-render is seen', async () => {
    const { session, evaluated } = fakePage()
    const signals = new PageSignals()
    signals.watch(1, session, 'main')
    await settleAfterAction(signals, 1, session, 'main', signals.mark(1))
    expect(String(evaluated[0]?.expression)).toContain(
      `least = ${ACTION_MIN_MS}`,
    )
  })

  it('an action that did not navigate settles on DOM quiet', async () => {
    const signals = new PageSignals()
    const page = fakePage()
    signals.watch(1, page.session, 'main')
    const mark = signals.mark(1)
    expect(
      await settleAfterAction(signals, 1, page.session, 'main', mark),
    ).toBe('quiet')
  })

  it('an action that navigated waits for the new document first', async () => {
    const signals = new PageSignals()
    const page = fakePage()
    signals.watch(1, page.session, 'main')
    const mark = signals.mark(1)
    page.fire('frameStartedNavigating', { frameId: 'main' })
    setTimeout(() => page.fire('domContentEventFired'), 30)
    const started = performance.now()
    expect(
      await settleAfterAction(signals, 1, page.session, 'main', mark),
    ).toBe('navigated')
    expect(performance.now() - started).toBeGreaterThanOrEqual(25)
  })

  it('a navigation that never loads ends at the budget, not later', async () => {
    const signals = new PageSignals()
    const page = fakePage()
    signals.watch(1, page.session, 'main')
    const mark = signals.mark(1)
    page.fire('frameStartedNavigating', { frameId: 'main' })
    const started = performance.now()
    expect(
      await settleAfterAction(signals, 1, page.session, 'main', mark, 2000),
    ).toBe('navigating')
    const took = performance.now() - started
    expect(took).toBeGreaterThanOrEqual(1900)
    expect(took).toBeLessThan(2600)
    // No new document came: nothing of the old one is waited on.
    expect(page.evaluated.length).toBe(0)
  })

  it('a slow navigation is waited on until its new document shows content', async () => {
    const signals = new PageSignals()
    const page = fakePage()
    signals.watch(1, page.session, 'main')
    const mark = signals.mark(1)
    page.fire('frameStartedNavigating', { frameId: 'main' })
    // A child frame's document is not the page's.
    page.fire('frameNavigated', { frame: { id: 'ad', parentId: 'main' } })
    // The new document arrives after the first wait is over: the settle
    // must still be waiting then (a timer's own start can run a little early,
    // so the check is that the document came first, not a count of ms).
    let arrived = false
    setTimeout(() => {
      arrived = true
      page.fire('frameNavigated', { frame: { id: 'main' } })
    }, NAVIGATED_SETTLE_MS + 200)
    expect(
      await settleAfterAction(signals, 1, page.session, 'main', mark),
    ).toBe('navigating')
    expect(arrived).toBe(true)
    expect(page.evaluated.length).toBe(1)
    expect(page.evaluated[0]?.contextId).toBe(77)
    expect(String(page.evaluated[0]?.expression)).toContain(
      `hold = ${SLOW_NAVIGATION_HOLD_MS}`,
    )
  })

  it('a slow navigation that reaches DOMContentLoaded is read then', async () => {
    const signals = new PageSignals()
    const page = fakePage({ hold: true })
    signals.watch(1, page.session, 'main')
    const mark = signals.mark(1)
    page.fire('frameStartedNavigating', { frameId: 'main' })
    page.fire('frameNavigated', { frame: { id: 'main' } })
    const late = NAVIGATED_SETTLE_MS + 200
    let loaded = false
    setTimeout(() => {
      loaded = true
      page.fire('domContentEventFired')
    }, late)
    const started = performance.now()
    expect(
      await settleAfterAction(signals, 1, page.session, 'main', mark),
    ).toBe('navigating')
    expect(loaded).toBe(true)
    expect(performance.now() - started).toBeLessThan(late + 600)
  })

  it('a navigation that gets no document (a download) is not waited on', async () => {
    const signals = new PageSignals()
    const page = fakePage()
    signals.watch(1, page.session, 'main')
    const mark = signals.mark(1)
    page.fire('frameStartedNavigating', { frameId: 'main' })
    page.fire('frameStoppedLoading', { frameId: 'main' })
    const started = performance.now()
    expect(
      await settleAfterAction(signals, 1, page.session, 'main', mark),
    ).toBe('navigating')
    expect(performance.now() - started).toBeLessThan(NAVIGATED_SETTLE_MS + 500)
    expect(page.evaluated.length).toBe(0)
  })
})
