import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { ref, remoteBatch, stepResult } from './batch'
import type { PageSignals, SignalMark } from './page-signals'

/** An action that did not navigate: how long its effect may take to land. */
export const ACTION_SETTLE_MS = 600
/** An action that started a navigation: its DOMContentLoaded plus one quiet interval. */
export const NAVIGATED_SETTLE_MS = 1500
/**
 * A navigation whose DOMContentLoaded is late (a phone on a slow network, a
 * page held in "loading" by its scripts): how long the action waits, in all,
 * for the new document to show content. Read sooner, the page is empty and
 * the model has to look again (each filter click on mobile Newegg
 * answered "(empty page)", then cost a snapshot step).
 */
export const SLOW_NAVIGATION_MS = 8000
/**
 * The new document of a slow navigation has its content once it has stopped
 * growing for this long: under SLOW_NAVIGATION_GROWTH more elements. Not DOM
 * quiet: a page that streams in for 13 s (mobile Newegg) is never
 * quiet meanwhile, but its results are in after 4 to 5 s and only hidden
 * markup follows.
 */
export const SLOW_NAVIGATION_HOLD_MS = 1000
export const SLOW_NAVIGATION_GROWTH = 0.03
/** The DOM holding still this long counts as settled. */
export const DOM_QUIET_MS = 100
/**
 * An action is never called settled sooner than this: a click that fetches,
 * then renders, leaves the DOM still for a moment first (a result drawn
 * 300 ms after the click is missed at 100 ms of quiet).
 */
export const ACTION_MIN_MS = 350
/** After DOMContentLoaded, how long an arrival (goto, reload, back) waits for quiet. */
export const ARRIVAL_QUIET_MS = 3000
/** How long a reload or history step may take to report its navigation starting. */
export const NAVIGATION_START_GRACE_MS = 150
/** A slow server: how long an arrival waits for the document to leave "loading". */
export const LOAD_TIMEOUT_MS = 30_000

const CDP_CALL_MS = 250
/** The same guard where the wait is worth a slow link's round trip (about a second by phone). */
const SLOW_CDP_CALL_MS = 3000

export type SettleOutcome = 'quiet' | 'busy' | 'navigated' | 'navigating'

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

function withTimeout<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    task,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error('settle timeout')), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * Resolves once the page's DOM holds still for `quietMs` (true), or after
 * `budgetMs` (false). The observer runs in an isolated world: the page cannot
 * see it, and nothing is written onto the page. A navigation during the wait
 * destroys the world and ends it (false).
 */
export async function waitForDomQuiet(
  session: ProtocolApi,
  frameId: string,
  quietMs = DOM_QUIET_MS,
  budgetMs = ACTION_SETTLE_MS,
  minMs = 0,
): Promise<boolean> {
  if (budgetMs <= 0) return false
  let contextId: number
  try {
    const world = await withTimeout(
      session.Page.createIsolatedWorld({ frameId, worldName: 'sumo_settle' }),
      CDP_CALL_MS,
    )
    contextId = world.executionContextId
  } catch {
    return false
  }
  // Quiet only counts once the page shows something, or says it is done (an
  // empty document must not burn the whole budget).
  const expression = `new Promise((resolve) => {
    const quiet = ${Math.round(quietMs)}, budget = ${Math.round(budgetMs)}, least = ${Math.round(minMs)}
    const start = performance.now()
    let last = start
    const observer = new MutationObserver(() => { last = performance.now() })
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
    const tick = () => {
      const now = performance.now()
      const shown = !!(document.body && document.body.childElementCount) || document.readyState === 'complete'
      if ((shown && now - last >= quiet && now - start >= least) || now - start >= budget) {
        observer.disconnect()
        resolve(shown && now - last >= quiet)
      } else setTimeout(tick, 25)
    }
    setTimeout(tick, quiet)
  })`
  try {
    const result = await withTimeout(
      session.Runtime.evaluate({
        expression,
        contextId,
        awaitPromise: true,
        returnByValue: true,
      }),
      budgetMs + CDP_CALL_MS,
    )
    return result.result?.value === true
  } catch {
    return false
  }
}

/**
 * Waits until the effect of an action done after `mark` has landed, so the
 * diff read next shows it: a main-frame navigation the action started reaches
 * DOMContentLoaded, then the DOM holds still for one quiet interval. Images,
 * iframes and the load event are not waited on. A navigation that is slower
 * than that is waited on until its new document shows content and holds
 * still (see SLOW_NAVIGATION_MS). Every outcome lets the caller read the page;
 * a dialog ends the wait at once.
 */
export async function settleAfterAction(
  signals: PageSignals,
  pageId: number,
  session: ProtocolApi,
  frameId: string,
  mark: SignalMark,
  slowNavigationMs = SLOW_NAVIGATION_MS,
): Promise<SettleOutcome> {
  const start = Date.now()
  if (signals.dialog(pageId)) return 'busy'
  if (!signals.navigatedSince(pageId, mark)) {
    const quiet = await waitForDomQuiet(
      session,
      frameId,
      DOM_QUIET_MS,
      ACTION_SETTLE_MS,
      ACTION_MIN_MS,
    )
    if (!signals.navigatedSince(pageId, mark)) return quiet ? 'quiet' : 'busy'
  }
  const left = () => NAVIGATED_SETTLE_MS - (Date.now() - start)
  const loaded = await signals.waitFor(
    pageId,
    () => signals.loadedSince(pageId, mark) || signals.dialog(pageId) !== null,
    left(),
  )
  if (signals.dialog(pageId)) return 'navigating'
  if (!loaded) {
    await waitForSlowNavigation(
      signals,
      pageId,
      session,
      frameId,
      mark,
      slowNavigationMs - (Date.now() - start),
    )
    return 'navigating'
  }
  await waitForDomQuiet(
    session,
    frameId,
    DOM_QUIET_MS,
    Math.max(left(), DOM_QUIET_MS * 2),
  )
  return 'navigated'
}

/**
 * The rest of a navigation that did not reach DOMContentLoaded in time: waits
 * for the new document to replace the old one, then for it to show content
 * and hold still, for DOMContentLoaded, for the load to stop (a download gets
 * no document), or for a dialog, whichever is first.
 */
async function waitForSlowNavigation(
  signals: PageSignals,
  pageId: number,
  session: ProtocolApi,
  frameId: string,
  mark: SignalMark,
  budgetMs: number,
): Promise<void> {
  const deadline = Date.now() + budgetMs
  const ended = () =>
    signals.loadedSince(pageId, mark) ||
    signals.stoppedSince(pageId, mark) ||
    signals.dialog(pageId) !== null
  await signals.waitFor(
    pageId,
    () => signals.committedSince(pageId, mark) || ended(),
    budgetMs,
  )
  const left = deadline - Date.now()
  if (ended() || left <= 0 || !signals.committedSince(pageId, mark)) return
  await Promise.race([
    waitForContent(session, frameId, left),
    signals.waitFor(pageId, ended, left),
  ])
}

/**
 * Resolves once the document shows content and has stopped growing (true), or
 * has left "loading", or after `budgetMs` (false). Runs in an isolated world,
 * like waitForDomQuiet; the element count is a live collection's length, so a
 * sample costs the page nothing.
 */
export async function waitForContent(
  session: ProtocolApi,
  frameId: string,
  budgetMs: number,
): Promise<boolean> {
  if (budgetMs <= 0) return false
  const expression = `new Promise((resolve) => {
    const budget = ${Math.round(budgetMs)}, hold = ${SLOW_NAVIGATION_HOLD_MS}, growth = ${SLOW_NAVIGATION_GROWTH}
    const start = performance.now()
    const all = document.getElementsByTagName('*')
    const samples = []
    const tick = () => {
      const now = performance.now(), n = all.length
      samples.push([now, n])
      while (samples.length > 1 && now - samples[1][0] >= hold) samples.shift()
      const old = samples[0]
      const shown = !!(document.body && document.body.childElementCount)
      const still = shown && now - old[0] >= hold && n - old[1] <= old[1] * growth
      if (still || document.readyState !== 'loading' || now - start >= budget) resolve(still)
      else setTimeout(tick, 100)
    }
    tick()
  })`
  try {
    // A phone's browser: the world and the wait inside it in one trip.
    const batch = remoteBatch(session)
    const answers = await (batch &&
      withTimeout(
        batch([
          {
            method: 'Page.createIsolatedWorld',
            params: { frameId, worldName: 'sumo_settle' },
          },
          {
            method: 'Runtime.evaluate',
            params: {
              expression,
              contextId: ref(0, 'executionContextId'),
              awaitPromise: true,
              returnByValue: true,
            },
          },
        ]),
        budgetMs + 2 * SLOW_CDP_CALL_MS,
      ))
    if (answers) {
      const waited = stepResult(answers[1])?.result as
        | { value?: unknown }
        | undefined
      return waited?.value === true
    }
    const world = await withTimeout(
      session.Page.createIsolatedWorld({ frameId, worldName: 'sumo_settle' }),
      SLOW_CDP_CALL_MS,
    )
    const result = await withTimeout(
      session.Runtime.evaluate({
        expression,
        contextId: world.executionContextId,
        awaitPromise: true,
        returnByValue: true,
      }),
      budgetMs + SLOW_CDP_CALL_MS,
    )
    return result.result?.value === true
  } catch {
    return false
  }
}

/**
 * An arrival (goto, reload, back, forward): the document leaves "loading"
 * (DOMContentLoaded; a slow server may take up to LOAD_TIMEOUT_MS), then its
 * DOM holds still for one interval, at most ARRIVAL_QUIET_MS. Never waits for
 * every image or the load event, which on a busy page come late or never.
 * `expectNavigation`: the command only asked for one (reload, history), so
 * give it a moment to start before reading the old document's state.
 */
export async function waitForArrival(
  session: ProtocolApi,
  frameId: string,
  opts: {
    signals?: PageSignals
    pageId?: number
    mark?: SignalMark
    expectNavigation?: boolean
  } = {},
): Promise<void> {
  const { signals, pageId, mark } = opts
  if (opts.expectNavigation && signals && pageId !== undefined && mark) {
    await signals.waitFor(
      pageId,
      () => signals.navigatedSince(pageId, mark),
      NAVIGATION_START_GRACE_MS,
    )
  }
  const deadline = Date.now() + LOAD_TIMEOUT_MS
  await delay(50)
  while (Date.now() < deadline) {
    if (signals && pageId !== undefined && signals.dialog(pageId)) return
    try {
      const result = await withTimeout(
        session.Runtime.evaluate({
          expression: 'document.readyState',
          returnByValue: true,
        }),
        2000,
      )
      if (result.result?.value && result.result.value !== 'loading') break
    } catch {
      // Execution context torn down mid-navigation: expected, keep polling.
    }
    await delay(100)
  }
  if (signals && pageId !== undefined && signals.dialog(pageId)) return
  await waitForDomQuiet(session, frameId, DOM_QUIET_MS, ARRIVAL_QUIET_MS)
}
