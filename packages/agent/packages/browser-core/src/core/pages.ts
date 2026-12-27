import type { TabInfo as ProtocolTabInfo } from '@sumo/cdp-protocol/domains/browser'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { PageCrashedError } from '../backends/page-crash'
import { logger } from '../logger'
import {
  type CdpConnection,
  EXCLUDED_URL_PREFIXES,
  type SessionId,
} from './connection'
import { PageSignals } from './page-signals'

export interface PageInfo {
  pageId: number
  targetId: string
  tabId: number
  url: string
  title: string
  isActive: boolean
  isLoading: boolean
  loadProgress: number
  isPinned: boolean
  windowId?: number
  index?: number
  groupId?: string
}

export interface PageSession {
  targetId: string
  sessionId: string
  session: ProtocolApi
  url: string
}

export interface PageManagerHooks {
  onSessionAttached?: (
    session: ProtocolApi,
    pageId: number,
    sessionId: string,
  ) => Promise<void>
  onPageDetached?: (pageId: number) => void
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/** Chromium's answer when a session id it once gave out is gone. */
export function isSessionGoneError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return (
    message.includes('No session with given id') ||
    message.includes('Session with given id not found')
  )
}

/** Owns the stable pageId registry and its attached CDP tab sessions. */
export class PageManager {
  private readonly pages = new Map<number, PageInfo>()
  private readonly sessions = new Map<string, SessionId>()
  /** One guarded handle per session id, so callers comparing sessions still match. */
  private readonly guarded = new Map<SessionId, ProtocolApi>()
  /** Tabs this agent opened: they keep working while hidden (see keepWorking). */
  private readonly agentTabs = new Set<number>()
  /** Pages kept working while hidden: the target, and the session it was asked on. */
  private readonly atWork = new Map<string, SessionId>()
  /** A run is at work: every page it uses keeps working while hidden. */
  private running = false
  /** Navigations, DOMContentLoaded and dialogs of each attached page. */
  readonly signals = new PageSignals()
  private connectionEpoch: number
  private nextPageId = 1

  constructor(
    private readonly cdp: CdpConnection,
    private readonly hooks: PageManagerHooks = {},
  ) {
    this.connectionEpoch = cdp.connectionEpoch()
  }

  /** Reconcile the registry with the browser's live tabs (upsert + drop vanished). */
  async list(): Promise<PageInfo[]> {
    await this.ensureConnected()
    const result = await this.cdp.Browser.getTabs()
    const tabs = (result.tabs as ProtocolTabInfo[]).filter(
      (tab) =>
        !EXCLUDED_URL_PREFIXES.some((prefix) => tab.url.startsWith(prefix)),
    )

    const seen = new Set<string>()
    for (const tab of tabs) {
      seen.add(tab.targetId)
      const existing =
        this.findByTarget(tab.targetId) ?? this.findByTab(tab.tabId)
      if (existing) {
        if (existing.targetId !== tab.targetId) {
          this.forgetSession(existing.targetId)
        }
        this.pages.set(
          existing.pageId,
          pageInfoFromProtocol(existing.pageId, tab, {
            windowId: existing.windowId,
          }),
        )
      } else {
        const pageId = this.nextPageId++
        this.pages.set(pageId, pageInfoFromProtocol(pageId, tab))
      }
    }

    for (const [pageId, info] of this.pages) {
      if (!seen.has(info.targetId)) {
        this.forgetSession(info.targetId)
        this.signals.forget(pageId)
        this.agentTabs.delete(info.tabId)
        this.pages.delete(pageId)
        this.hooks.onPageDetached?.(pageId)
      }
    }

    return [...this.pages.values()].sort((a, b) => a.pageId - b.pageId)
  }

  getInfo(pageId: number): PageInfo | undefined {
    return this.pages.get(pageId)
  }

  getTabId(pageId: number): number | undefined {
    return this.pages.get(pageId)?.tabId
  }

  /** Resolve a pageId to its attached CDP session, listing pages first if unseen. */
  async getSession(pageId: number): Promise<PageSession> {
    const reconnected = await this.ensureConnected()
    let info = this.pages.get(pageId)
    if (!info || reconnected) {
      await this.list()
      info = this.pages.get(pageId)
    }
    if (!info) {
      throw new Error(`Unknown page ${pageId}. List pages to see what is open.`)
    }
    const sessionId = await this.attach(info.targetId, pageId)
    const session = this.handle(info.targetId, sessionId)
    this.keepWorking(info, sessionId, session)
    return { targetId: info.targetId, sessionId, session, url: info.url }
  }

  /** A run starts: the pages it uses keep working while the user is elsewhere. */
  startRun(): void {
    this.running = true
  }

  /** The runs ended: their pages rest again when hidden, as any other. */
  async endRun(): Promise<void> {
    this.running = false
    const pages = [...this.atWork]
    this.atWork.clear()
    await Promise.allSettled(
      pages
        .filter(([targetId, sessionId]) => {
          return this.sessions.get(targetId) === sessionId
        })
        .map(([targetId, sessionId]) =>
          this.handle(targetId, sessionId).Emulation.setFocusEmulationEnabled({
            enabled: false,
          }),
        ),
    )
  }

  /**
   * Chromium gives a hidden page one timer a second and no frames, and its clicks
   * and fills can wait seconds for an answer. Focus emulation lets it run at full
   * speed. For the pages of a run and the tabs the agent opened; any other tab
   * keeps its real state. Not waited for: the page's next command comes after it.
   */
  private keepWorking(
    info: PageInfo,
    sessionId: SessionId,
    session: ProtocolApi,
  ): void {
    if (!this.running && !this.agentTabs.has(info.tabId)) return
    if (this.atWork.get(info.targetId) === sessionId) return
    this.atWork.set(info.targetId, sessionId)
    session.Emulation.setFocusEmulationEnabled({ enabled: true }).catch(() => {
      // A crashed page: asked again at its next use.
      if (this.atWork.get(info.targetId) === sessionId) {
        this.atWork.delete(info.targetId)
      }
    })
  }

  getAttachedSession(pageId: number): ProtocolApi | null {
    const info = this.pages.get(pageId)
    if (!info) return null
    const sessionId = this.sessions.get(info.targetId)
    return sessionId ? this.handle(info.targetId, sessionId) : null
  }

  async getActive(): Promise<PageInfo | null> {
    await this.ensureConnected()
    const result = await this.cdp.Browser.getActiveTab()
    if (!result.tab) return null

    await this.list()
    const tab = result.tab as ProtocolTabInfo
    return this.findByTarget(tab.targetId) ?? null
  }

  async refresh(pageId: number): Promise<PageInfo | undefined> {
    await this.ensureConnected()
    let info = this.pages.get(pageId)
    if (!info) {
      await this.list()
      info = this.pages.get(pageId)
    }
    if (!info) return undefined
    const observed = { ...info }

    try {
      const result = await this.cdp.Browser.getTabInfo({
        tabId: observed.tabId,
      })
      const tab = result.tab as ProtocolTabInfo
      const updated = pageInfoFromProtocol(pageId, tab, {
        windowId: observed.windowId,
      })
      const current = this.pages.get(pageId)
      if (!current) return undefined
      // Browser reconciliation can rebind a stable page ID while CDP is in
      // flight. A stale response must not overwrite the newer incarnation.
      if (!samePageInfo(current, observed)) return current
      if (updated.targetId !== observed.targetId) {
        this.forgetSession(observed.targetId)
      }
      this.pages.set(pageId, updated)
      return updated
    } catch {
      await this.list()
      return this.pages.get(pageId)
    }
  }

  async resolveTabIds(tabIds: number[]): Promise<Map<number, number>> {
    await this.list()
    const tabToPage = new Map<number, number>()
    for (const info of this.pages.values()) {
      if (tabIds.includes(info.tabId)) tabToPage.set(info.tabId, info.pageId)
    }
    return tabToPage
  }

  async newPage(
    url: string,
    opts?: {
      background?: boolean
      windowId?: number
      tabGroupId?: string
      /** Per-call creation handoff, before navigation/load waits. Never global. */
      onCreated?: (tabId: number) => void
    },
  ): Promise<number> {
    await this.ensureConnected()
    const created = await this.cdp.Browser.createTab({
      url,
      ...(opts?.background !== undefined && { background: opts.background }),
      ...(opts?.windowId !== undefined && { windowId: opts.windowId }),
    })
    const tabId = (created.tab as ProtocolTabInfo).tabId
    this.agentTabs.add(tabId)
    opts?.onCreated?.(tabId)

    // Sumo: the tab joins its run's group at once, never only
    // after its page loaded (up to 3 s outside the group).
    if (opts?.tabGroupId) {
      try {
        await this.cdp.Browser.addTabsToGroup({
          groupId: opts.tabGroupId,
          tabIds: [tabId],
        })
      } catch (error) {
        logger.warn('Failed to add new page to default tab group', {
          tabGroupId: opts.tabGroupId,
          tabId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    let tab: ProtocolTabInfo | undefined
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        tab = (await this.cdp.Browser.getTabInfo({ tabId }))
          .tab as ProtocolTabInfo
        if (!tab.isLoading || tab.loadProgress >= 1) break
      } catch {}
      await delay(100)
    }
    if (!tab) {
      // Never leave a tab behind for an open that failed.
      await this.cdp.Browser.closeTab({ tabId }).catch(() => undefined)
      this.agentTabs.delete(tabId)
      throw new Error(`Tab ${tabId} not found after creation`)
    }

    // A phone may load the address in a page that was open: that page keeps its id.
    const pageId = this.findByTarget(tab.targetId)?.pageId ?? this.nextPageId++
    this.pages.set(pageId, pageInfoFromProtocol(pageId, tab, { url }))
    return pageId
  }

  async close(pageId: number): Promise<void> {
    const info = this.pages.get(pageId)
    if (!info) throw new Error(`Unknown page ${pageId}.`)
    await this.cdp.Browser.closeTab({ tabId: info.tabId })
    this.forgetSession(info.targetId)
    this.signals.forget(pageId)
    this.agentTabs.delete(info.tabId)
    this.pages.delete(pageId)
    this.hooks.onPageDetached?.(pageId)
  }

  async move(
    pageId: number,
    opts?: { windowId?: number; index?: number },
  ): Promise<PageInfo> {
    await this.ensureConnected()
    const info = (await this.refresh(pageId)) ?? this.requireInfo(pageId)
    const result = await this.cdp.Browser.moveTab({
      tabId: info.tabId,
      ...(opts?.windowId !== undefined && { windowId: opts.windowId }),
      ...(opts?.index !== undefined && { index: opts.index }),
    })
    return this.updateFromTab(pageId, result.tab as ProtocolTabInfo)
  }

  detachSession(sessionId: SessionId): void {
    for (const [targetId, sid] of this.sessions) {
      if (sid === sessionId) {
        this.forgetSession(targetId, sessionId)
        return
      }
    }
  }

  /**
   * Drops a cached session so the next call attaches afresh. By value when
   * `sessionId` is given: a late refusal of an old session never drops its
   * replacement.
   */
  private forgetSession(targetId: string, sessionId?: SessionId): void {
    const cached = this.sessions.get(targetId)
    if (!cached || (sessionId && cached !== sessionId)) return
    this.sessions.delete(targetId)
    this.atWork.delete(targetId)
    this.guarded.delete(cached)
    const page = this.findByTarget(targetId)
    if (page) this.signals.forget(page.pageId)
  }

  /**
   * The session handle callers get. Chromium can drop a page's session without
   * a detach event; a handle that kept the dead id failed every call until the
   * tab closed. Any command refused as "no session" now forgets it, so the
   * next call (and input's one retry) attaches a new one.
   */
  private handle(targetId: string, sessionId: SessionId): ProtocolApi {
    const existing = this.guarded.get(sessionId)
    if (existing) return existing
    const raw = this.cdp.session(sessionId)
    const forget = (error: unknown) => {
      if (isSessionGoneError(error)) this.forgetSession(targetId, sessionId)
    }
    const domains = new Map<PropertyKey, unknown>()
    const guarded = new Proxy(raw, {
      get(target, prop, receiver) {
        const domain = Reflect.get(target, prop, receiver)
        if (!domain || typeof domain !== 'object') return domain
        const known = domains.get(prop)
        if (known) return known
        const wrapped = new Proxy(domain as object, {
          get(d, method, r) {
            const fn = Reflect.get(d, method, r)
            if (typeof fn !== 'function') return fn
            return (...args: unknown[]) => {
              let result: unknown
              try {
                result = fn.apply(d, args)
              } catch (error) {
                forget(error)
                throw error
              }
              if (result instanceof Promise) {
                return result.catch((error: unknown) => {
                  forget(error)
                  throw error
                })
              }
              return result
            }
          },
        })
        domains.set(prop, wrapped)
        return wrapped
      },
    })
    this.guarded.set(sessionId, guarded)
    return guarded
  }

  private async attach(targetId: string, pageId: number): Promise<SessionId> {
    await this.ensureConnected()
    const cached = this.sessions.get(targetId)
    if (cached) return cached

    const { sessionId } = await this.cdp.Target.attachToTarget({
      targetId,
      flatten: true,
    })
    const session = this.handle(targetId, sessionId)
    const enable = () =>
      Promise.all([
        session.Page.enable(),
        session.DOM.enable(),
        session.Runtime.enable(),
        session.Accessibility.enable(),
      ])
    await enable().catch((error: unknown) => {
      // The page had crashed already. Its session still takes the navigation
      // that loads it again, and only then these.
      if (!(error instanceof PageCrashedError)) throw error
      const stop = session.Inspector.on('targetReloadedAfterCrash', () => {
        stop()
        void enable().catch(() => undefined)
      })
    })
    this.sessions.set(targetId, sessionId)
    // A tab's main frame id is its target id.
    this.signals.watch(pageId, session, targetId)
    await this.hooks.onSessionAttached?.(session, pageId, sessionId)
    return sessionId
  }

  private async ensureConnected(): Promise<boolean> {
    if (!this.cdp.isConnected()) {
      await this.waitForConnection()
    }

    const epoch = this.cdp.connectionEpoch()
    if (epoch !== this.connectionEpoch) {
      this.sessions.clear()
      this.guarded.clear()
      this.connectionEpoch = epoch
      return true
    }
    return false
  }

  private async waitForConnection(): Promise<void> {
    const deadline = Date.now() + 5000
    while (!this.cdp.isConnected() && Date.now() < deadline) {
      await delay(50)
    }
    if (!this.cdp.isConnected()) throw new Error('CDP not connected')
  }

  private findByTarget(targetId: string): PageInfo | undefined {
    for (const info of this.pages.values()) {
      if (info.targetId === targetId) return info
    }
    return undefined
  }

  private findByTab(tabId: number): PageInfo | undefined {
    for (const info of this.pages.values()) {
      if (info.tabId === tabId) return info
    }
    return undefined
  }

  private requireInfo(pageId: number): PageInfo {
    const info = this.pages.get(pageId)
    if (!info) {
      throw new Error(`Unknown page ${pageId}. List pages to see what is open.`)
    }
    return info
  }

  private updateFromTab(pageId: number, tab: ProtocolTabInfo): PageInfo {
    const info = this.requireInfo(pageId)
    const updated = pageInfoFromProtocol(pageId, tab, {
      windowId: info.windowId,
    })
    this.pages.set(pageId, updated)
    return updated
  }
}

function samePageInfo(left: PageInfo, right: PageInfo): boolean {
  return (
    left.pageId === right.pageId &&
    left.targetId === right.targetId &&
    left.tabId === right.tabId &&
    left.url === right.url &&
    left.title === right.title &&
    left.isActive === right.isActive &&
    left.isLoading === right.isLoading &&
    left.loadProgress === right.loadProgress &&
    left.isPinned === right.isPinned &&
    left.windowId === right.windowId &&
    left.index === right.index &&
    left.groupId === right.groupId
  )
}

/**
 * Projects the generated wire tab into Sumo-owned page state so
 * compatibility-only protocol fields cannot escape through structured results.
 */
function pageInfoFromProtocol(
  pageId: number,
  tab: ProtocolTabInfo,
  fallback: { windowId?: number; url?: string } = {},
): PageInfo {
  const windowId = tab.windowId ?? fallback.windowId
  return {
    pageId,
    targetId: tab.targetId,
    tabId: tab.tabId,
    url: tab.url || fallback.url || '',
    title: tab.title,
    isActive: tab.isActive,
    isLoading: tab.isLoading,
    loadProgress: tab.loadProgress,
    isPinned: tab.isPinned,
    ...(windowId !== undefined && { windowId }),
    ...(tab.index !== undefined && { index: tab.index }),
    ...(tab.groupId !== undefined && { groupId: tab.groupId }),
  }
}
