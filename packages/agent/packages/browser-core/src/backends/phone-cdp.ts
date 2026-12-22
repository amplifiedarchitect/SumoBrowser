/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import type { TabInfo, WindowInfo } from '@sumo/cdp-protocol/domains/browser'
import type { TargetInfo } from '@sumo/cdp-protocol/domains/target'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import {
  type BatchStep,
  remoteBatch,
  type StepAnswer,
  setRemoteBatch,
} from '../core/batch'
import { CdpBackend, type CdpBackendConfig } from './cdp'

/** A phone has one window; its id is fixed. */
export const PHONE_WINDOW_ID = 1

/** How long the visible-tab answer is reused: a step reads the tab list several times. */
const ACTIVE_TTL_MS = 1500

/**
 * How long the sessions that ask each page "are you on screen?" are kept after the last tab
 * question. Kept, the question is one round trip beside the tab list; opened anew each time it
 * was three, one after another, and over SumoLink (Tor) a round trip is about half a second:
 * every action a phone run took paid 1.5-4 s for it.
 */
const ASK_SESSIONS_IDLE_MS = 60_000

/**
 * How long one page gets to say whether it is on screen. A kept session that has
 * not answered by then is given up and its page asked anew; a page that does not
 * answer the new question either counts as not on screen. A phone freezes its
 * background tabs, and a frozen tab never answers: waiting for all of them cost
 * every tool about 70 s once the phone had a dozen tabs.
 */
const KEPT_ANSWER_MS = 3000

/** The link's own call: the phone end runs it, the browser never sees it. */
const BATCH_METHOD = 'SumoLink.batch'

function answerWithin<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    answer,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error('no answer')), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** The index of the first answer that is true, as soon as it is; -1 once all are false. */
function firstTrue(answers: Promise<boolean>[]): Promise<number> {
  return new Promise((resolve) => {
    let open = answers.length
    if (open === 0) resolve(-1)
    answers.forEach((answer, index) => {
      answer
        .catch(() => false)
        .then((yes) => {
          if (yes) resolve(index)
          else if (--open === 0) resolve(-1)
        })
    })
  })
}

/**
 * The phone's browser, driven by the PC's agent over SumoLink. Android's Chromium speaks
 * standard CDP but not Sumo's own `Browser.*` tab and window calls, so those few
 * are answered here from the Target domain: one window, the page targets are the
 * tabs, the visible page is the active tab, no tab groups. Everything else goes to
 * the phone unchanged. A lost phone never stops the server (no exit on reconnect
 * failure): the chat reports it and the desktop keeps working.
 */
export class PhoneCdpBackend extends CdpBackend {
  private readonly tabIds = new Map<string, number>()
  private nextTabId = 1
  private active: { targetId: string | null; at: number } | null = null
  /** targetId -> the session that asks that page whether it is on screen. */
  private readonly askSessions = new Map<string, string>()
  private askIdle: ReturnType<typeof setTimeout> | undefined

  /**
   * The page this run opened, and the connection it was opened on: every
   * page a phone opens goes dark, then white, for 0.5-1 s before it paints, so after the run's
   * first page a new page loads in that one instead of opening another. Cleared when the run
   * ends: its hold on sites' permission prompts is released (core/session.ts), the one call a
   * run sends at its end.
   */
  private runPage: { targetId: string; epoch: number } | null = null
  /** Opens in flight: a page opened beside another (a script's parallel opens) is a new one. */
  private opening = 0

  /**
   * Whether the phone end of the link runs a batch (core/batch.ts): not known
   * until the first one is tried, and asked again after a new connection (the
   * phone app may have been updated meanwhile).
   */
  private batchRuns: { epoch: number; yes: boolean } | undefined

  constructor(config: CdpBackendConfig) {
    super({ ...config, exitOnReconnectFailure: false })
  }

  override session(sessionId: string): ProtocolApi {
    const session = super.session(sessionId)
    if (!remoteBatch(session)) {
      setRemoteBatch(session, (steps) => this.batch(steps, sessionId))
    }
    return session
  }

  /** Runs a chain of calls at the phone in one trip; undefined when it cannot. */
  private async batch(
    steps: BatchStep[],
    sessionId: string,
  ): Promise<StepAnswer[] | undefined> {
    const epoch = this.connectionEpoch()
    if (this.batchRuns?.epoch === epoch && !this.batchRuns.yes) return undefined
    try {
      const answer = (await super.rawSend(
        BATCH_METHOD,
        { steps },
        sessionId,
      )) as { steps?: StepAnswer[] } | undefined
      if (!Array.isArray(answer?.steps)) {
        throw new Error('CDP error: the batch came back without its steps')
      }
      this.batchRuns = { epoch, yes: true }
      return answer.steps
    } catch (error) {
      // An older phone app passes the call to its browser, which does not know it.
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes(BATCH_METHOD) && /wasn't found/.test(message)) {
        this.batchRuns = { epoch, yes: false }
        return undefined
      }
      throw error
    }
  }

  override async rawSend(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<unknown> {
    if (!sessionId && method.startsWith('Browser.')) {
      if (method === 'Browser.resetPermissions') this.runPage = null
      const answer = this.emulate(method.slice('Browser.'.length), params ?? {})
      if (answer) return answer
    }
    return super.rawSend(method, params, sessionId)
  }

  override async rawSendJson(
    method: string,
    paramsJson: string,
    sessionId?: string,
  ): Promise<unknown> {
    if (!sessionId && method.startsWith('Browser.')) {
      const parsed: unknown = JSON.parse(paramsJson)
      const params =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {}
      const answer = this.emulate(method.slice('Browser.'.length), params)
      if (answer) return answer
    }
    return super.rawSendJson(method, paramsJson, sessionId)
  }

  /** The answer for one of Sumo's own Browser calls; undefined for a standard one. */
  private emulate(
    name: string,
    params: Record<string, unknown>,
  ): Promise<unknown> | undefined {
    switch (name) {
      case 'getTabs':
        return this.tabs().then((tabs) => ({ tabs }))
      case 'getActiveTab':
        return this.tabs().then((tabs) => ({
          tab: tabs.find((tab) => tab.isActive),
        }))
      case 'getTabInfo':
        return this.tab(params).then((tab) => ({ tab }))
      case 'createTab':
        return this.createTab(params)
      case 'closeTab':
        return this.targetOf(params)
          .then((targetId) => super.rawSend('Target.closeTarget', { targetId }))
          .then(() => this.forgetActive())
      case 'activateTab':
        return this.activateTab(params)
      case 'moveTab':
        // One window: a tab stays where it is.
        return this.tab(params).then((tab) => ({ tab }))
      case 'addTabsToGroup':
      case 'removeTabsFromGroup':
      case 'ungroupTabs':
        return Promise.resolve({})
      case 'getTabGroups':
        return Promise.resolve({ groups: [] })
      case 'getWindows':
        return this.window().then((window) => ({ windows: [window] }))
      case 'getActiveWindow':
      case 'createWindow':
        // A phone has one window: "a new window" is that one.
        return this.window().then((window) => ({ window }))
      case 'activateWindow':
        return Promise.resolve({})
      case 'closeWindow':
        return Promise.reject(
          new Error('A phone has one window; close its tabs instead.'),
        )
      default:
        return undefined
    }
  }

  private async pageTargets(): Promise<TargetInfo[]> {
    const { targetInfos } = (await super.rawSend('Target.getTargets', {})) as {
      targetInfos: TargetInfo[]
    }
    return targetInfos.filter((target) => target.type === 'page')
  }

  private async tabs(): Promise<TabInfo[]> {
    // Asked beside the tab list, not after it: the pages known from the last list answer in
    // the same round trip. Not asked while the last answer is still good.
    const asked = this.activeIsFresh() ? undefined : this.askKnownPages()
    const pages = await this.pageTargets()
    this.dropAskSessionsExcept(pages)
    const activeId = await this.activeTarget(pages, asked)
    return pages.map((target, index) =>
      this.toTab(target, index, target.targetId === activeId),
    )
  }

  private async tab(params: Record<string, unknown>): Promise<TabInfo> {
    const tabs = await this.tabs()
    const found = tabs.find(
      (tab) =>
        (params.tabId !== undefined && tab.tabId === params.tabId) ||
        (params.targetId !== undefined && tab.targetId === params.targetId),
    )
    if (!found) {
      throw new Error(
        `No tab ${String(params.tabId ?? params.targetId)} on the phone.`,
      )
    }
    return found
  }

  private async targetOf(params: Record<string, unknown>): Promise<string> {
    if (typeof params.targetId === 'string') return params.targetId
    return (await this.tab(params)).targetId
  }

  private async createTab(
    params: Record<string, unknown>,
  ): Promise<{ tab: TabInfo }> {
    const url = typeof params.url === 'string' ? params.url : 'about:blank'
    const alone = this.opening++ === 0
    try {
      const reuse = alone ? await this.runPageInFront() : null
      if (reuse) {
        await this.navigate(reuse, url)
        this.active = { targetId: reuse, at: Date.now() }
        // The list may still carry the address it had before: this one is loading in it.
        return { tab: { ...(await this.tab({ targetId: reuse })), url } }
      }
      const { targetId } = (await super.rawSend('Target.createTarget', {
        url,
      })) as { targetId: string }
      // A phone shows the tab it opens: it is the active one now.
      this.active = { targetId, at: Date.now() }
      this.runPage = { targetId, epoch: this.connectionEpoch() }
      return { tab: await this.tab({ targetId }) }
    } finally {
      this.opening--
    }
  }

  /** The run's own page, when it is still open and on screen; null otherwise. */
  private async runPageInFront(): Promise<string | null> {
    const own = this.runPage
    if (!own || own.epoch !== this.connectionEpoch()) return null
    const pages = await this.pageTargets()
    if (!pages.some((page) => page.targetId === own.targetId)) {
      this.runPage = null
      return null
    }
    // The person moved to another page: theirs is left alone, and a new one opens.
    return (await this.activeTarget(pages)) === own.targetId
      ? own.targetId
      : null
  }

  /**
   * Loads an address in a page. Page.navigate answers once the new document is committed (or
   * failed: the page then shows the browser's error page, which the tools read as a dead site).
   */
  private async navigate(targetId: string, url: string): Promise<void> {
    let sessionId = this.askSessions.get(targetId)
    if (!sessionId) {
      const attached = (await super.rawSend('Target.attachToTarget', {
        targetId,
        flatten: true,
      })) as { sessionId: string }
      sessionId = attached.sessionId
      this.keepAskSession(targetId, sessionId)
    }
    await super.rawSend('Page.navigate', { url }, sessionId)
  }

  /** Brings a tab forward; the one already on screen is left as it is (no flash). */
  private async activateTab(
    params: Record<string, unknown>,
  ): Promise<Record<string, never>> {
    const targetId = await this.targetOf(params)
    if ((await this.activeTarget(await this.pageTargets())) === targetId) {
      return {}
    }
    await super.rawSend('Target.activateTarget', { targetId })
    this.active = { targetId, at: Date.now() }
    return {}
  }

  private async window(): Promise<WindowInfo> {
    const tabs = await this.tabs()
    return {
      windowId: PHONE_WINDOW_ID,
      windowType: 'normal',
      bounds: { windowState: 'maximized' },
      isActive: true,
      isVisible: true,
      tabCount: tabs.length,
      activeTabId: tabs.find((tab) => tab.isActive)?.tabId,
    }
  }

  /**
   * The tab on screen: the one page whose document is visible. One page is
   * the active one without asking. The answer is reused briefly, as a step
   * lists tabs several times and each question costs a round trip over Tor.
   */
  private async activeTarget(
    pages: TargetInfo[],
    asked?: Map<string, Promise<boolean | undefined>>,
  ): Promise<string | null> {
    if (pages.length === 0) return null
    if (pages.length === 1) return pages[0].targetId
    const cached = this.active
    if (
      cached &&
      this.activeIsFresh() &&
      pages.some((page) => page.targetId === cached.targetId)
    ) {
      return cached.targetId
    }
    // The first page that says it is on screen is the answer: the others are
    // not waited on (a frozen background tab never answers).
    const known = asked ?? this.askKnownPages()
    const index = await firstTrue(
      pages.map(async (page) => {
        const kept = await known.get(page.targetId)
        if (kept !== undefined) return kept
        return answerWithin(
          this.isVisible(page.targetId),
          KEPT_ANSWER_MS,
        ).catch(() => false)
      }),
    )
    const targetId = index >= 0 ? pages[index].targetId : pages[0].targetId
    this.active = { targetId, at: Date.now() }
    return targetId
  }

  private activeIsFresh(): boolean {
    return this.active !== null && Date.now() - this.active.at < ACTIVE_TTL_MS
  }

  /**
   * Asks every page that has a kept session, all at once, and hands back each
   * page's answer as it comes; undefined for a page that has to be asked anew.
   */
  private askKnownPages(): Map<string, Promise<boolean | undefined>> {
    const answers = new Map<string, Promise<boolean | undefined>>()
    for (const [targetId, sessionId] of this.askSessions) {
      answers.set(
        targetId,
        answerWithin(this.askVisible(sessionId), KEPT_ANSWER_MS).catch(() => {
          // The session is gone (the page closed, the link reconnected) or did not answer:
          // that page is asked anew, the way every page was asked before sessions were kept.
          if (this.askSessions.get(targetId) === sessionId) {
            this.askSessions.delete(targetId)
            this.detach(sessionId)
          }
          return undefined
        }),
      )
    }
    return answers
  }

  private async askVisible(sessionId: string): Promise<boolean> {
    const { result } = (await super.rawSend(
      'Runtime.evaluate',
      { expression: 'document.visibilityState', returnByValue: true },
      sessionId,
    )) as { result?: { value?: unknown } }
    return result?.value === 'visible'
  }

  /** A page seen for the first time: open its session, ask, and keep the session. */
  private async isVisible(targetId: string): Promise<boolean> {
    try {
      const { sessionId } = (await super.rawSend('Target.attachToTarget', {
        targetId,
        flatten: true,
      })) as { sessionId: string }
      this.keepAskSession(targetId, sessionId)
      return await this.askVisible(sessionId)
    } catch {
      return false
    }
  }

  private keepAskSession(targetId: string, sessionId: string): void {
    const earlier = this.askSessions.get(targetId)
    if (earlier && earlier !== sessionId) this.detach(earlier)
    this.askSessions.set(targetId, sessionId)
    // Closed again once no run asks: a phone's page is not held by a session nobody uses.
    if (this.askIdle) clearTimeout(this.askIdle)
    this.askIdle = setTimeout(
      () => this.dropAskSessionsExcept([]),
      ASK_SESSIONS_IDLE_MS,
    )
    this.askIdle.unref?.()
  }

  private dropAskSessionsExcept(pages: TargetInfo[]): void {
    const live = new Set(pages.map((page) => page.targetId))
    for (const [targetId, sessionId] of this.askSessions) {
      if (live.has(targetId)) continue
      this.askSessions.delete(targetId)
      this.detach(sessionId)
    }
    if (this.askSessions.size > 0 && this.askIdle) this.askIdle.refresh?.()
  }

  private detach(sessionId: string): void {
    super
      .rawSend('Target.detachFromTarget', { sessionId })
      .catch(() => undefined)
  }

  private forgetActive(): Record<string, never> {
    this.active = null
    return {}
  }

  private toTab(target: TargetInfo, index: number, isActive: boolean): TabInfo {
    let tabId = this.tabIds.get(target.targetId)
    if (tabId === undefined) {
      tabId = this.nextTabId++
      this.tabIds.set(target.targetId, tabId)
    }
    return {
      tabId,
      targetId: target.targetId,
      url: target.url,
      title: target.title,
      isActive,
      // Load state comes from the page's own events once attached.
      isLoading: false,
      loadProgress: 1,
      isPinned: false,
      isHidden: false,
      windowId: PHONE_WINDOW_ID,
      index,
    }
  }
}
