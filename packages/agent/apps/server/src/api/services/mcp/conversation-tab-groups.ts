/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import { logger } from '../../../lib/logger'
import type { ActiveConversationRun } from '../conversation-runs'

const GROUP_OPERATION_TIMEOUT_MS = 10_000
const TAB_GROUP_COLORS = [
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
  'orange',
] as const

interface GroupState {
  groupId: string
  windowId?: number
  /** The run whose start tabs this group already holds. */
  runId?: string
  /** Its title: a group dragged to another window is found again by it. */
  title?: string
}

interface GroupInfo {
  groupId: string
  windowId?: number
  tabIds: number[]
  title?: string
  color?: string
}

/** A new run's group takes the first color no other group in its window has. */
const GROUP_COLOR_ORDER = [
  'blue',
  'green',
  'purple',
  'orange',
  'pink',
  'red',
  'yellow',
  'cyan',
  'grey',
] as const

/**
 * Each conversation's group title, kept across restarts: Chrome brings tab
 * groups back when Sumo starts again, the server's memory of them does not,
 * and the title is how the conversation's group is found again.
 */
export interface GroupTitles {
  get(conversationId: string): string | undefined
  set(conversationId: string, title: string): void
  /** The last conversation that took this title. */
  newest(title: string): string | undefined
}

/** Titles for this server's life only (tests, and when no file is given). */
export function memoryGroupTitles(): GroupTitles {
  const titles = new Map<string, string>()
  return {
    get: (conversationId) => titles.get(conversationId),
    set: (conversationId, title) => {
      titles.set(conversationId, title)
    },
    newest: (title) => newestWith(titles, title),
  }
}

function newestWith(
  titles: ReadonlyMap<string, string>,
  title: string,
): string | undefined {
  let newest: string | undefined
  for (const [conversationId, saved] of titles) {
    if (saved === title) newest = conversationId
  }
  return newest
}

const MAX_SAVED_TITLES = 500

/** Titles saved in a JSON file, newest last, the oldest dropped past 500. */
export function fileGroupTitles(path: string): GroupTitles {
  let titles: Map<string, string> | undefined
  const load = (): Map<string, string> => {
    if (titles) return titles
    titles = new Map()
    try {
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'))
      for (const [conversationId, title] of Object.entries(
        asRecord(saved) ?? {},
      )) {
        if (typeof title === 'string') titles.set(conversationId, title)
      }
    } catch {
      // No file yet, or an unreadable one: start empty.
    }
    return titles
  }
  return {
    get: (conversationId) => load().get(conversationId),
    newest: (title) => newestWith(load(), title),
    set: (conversationId, title) => {
      const all = load()
      if (all.get(conversationId) === title) return
      all.delete(conversationId)
      all.set(conversationId, title)
      for (const oldest of all.keys()) {
        if (all.size <= MAX_SAVED_TITLES) break
        all.delete(oldest)
      }
      try {
        mkdirSync(dirname(path), { recursive: true })
        const temporary = `${path}.tmp`
        writeFileSync(temporary, JSON.stringify(Object.fromEntries(all)))
        renameSync(temporary, path)
      } catch (error) {
        logger.warn('Agent tab group titles could not be saved', {
          error: errorText(error),
        })
      }
    },
  }
}

/** Where a run's new tabs open: inside its group, in that group's window. */
export interface TabPlacement {
  defaultTabGroupId: string
  defaultWindowId?: number
}

/**
 * Sumo: one Chrome tab group per conversation, the run's
 * visible handle. The tab the chat was sent from is its first member (by
 * Chrome tab id, so the assistant's own page counts too); tabs the run opens
 * are created inside it, in its window; tabs the user links in the assistant
 * window join it (moved to its window if they sit in another, so they travel
 * with it), and tabs the user unlinks leave it and are no longer driven by
 * the run. After a restart the group is found again by its saved title. Per-conversation queues serialize check/create/remember, so
 * concurrent opens never make two groups. State outlives runs.
 */
export class ConversationTabGroups {
  private readonly groups = new Map<string, GroupState>()
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly linked = new Map<string, Set<number>>()
  private readonly unlinked = new Map<string, Set<number>>()
  /** The tabs that belong in each group: start, linked and run-opened tabs. */
  private readonly members = new Map<string, Set<number>>()
  /** The tabs each conversation's runs opened themselves. */
  private readonly opened = new Map<string, Set<number>>()
  /** Member tabs seen inside the group: one that is no longer there was dragged out. */
  private readonly seen = new Map<string, Set<number>>()
  /** The run each conversation last started, so a new run's start tab is its own again. */
  private readonly runsStarted = new Map<string, string>()

  constructor(
    private readonly browserSession: BrowserSession,
    private readonly titles: GroupTitles = memoryGroupTitles(),
  ) {}

  /**
   * Makes sure the run's group exists with its start tab first, and returns
   * where its new tabs open. Never throws: without a placement the run's tabs
   * are grouped after they open (addCreatedPages).
   */
  async placementFor(
    run: ActiveConversationRun,
  ): Promise<TabPlacement | undefined> {
    if (!run.panelsVisible || !run.tabGroup || run.homeTabIds.length === 0) {
      return undefined
    }
    const current = this.groups.get(run.conversationId)
    if (this.runsStarted.get(run.conversationId) !== run.runId) {
      // The user sent this run from its start tab: it is the run's again even
      // if an earlier run's tab was dragged out of the group.
      this.runsStarted.set(run.conversationId, run.runId)
      for (const tabId of run.homeTabIds) {
        this.unlinked.get(run.conversationId)?.delete(tabId)
        this.seen.get(run.conversationId)?.delete(tabId)
      }
    }
    try {
      const state = await this.enqueue(run.conversationId, () =>
        current?.runId === run.runId
          ? this.ejectStrangers(run.conversationId)
          : this.ensureGrouped(run, []),
      )
      return state ? placement(state) : undefined
    } catch (error) {
      logger.warn('Agent tab group setup failed', {
        conversationId: run.conversationId,
        error: errorText(error),
      })
      return undefined
    }
  }

  /** Starts detached work; the caller's browser-tool result is never delayed. */
  addCreatedPages(
    run: ActiveConversationRun,
    pageIds: readonly number[],
  ): void {
    void this.enqueue(run.conversationId, async () => {
      await this.browserSession.pages.list()
      const group = this.groups.get(run.conversationId)
      const tabIds = [...new Set(pageIds)].flatMap((pageId) => {
        const page = this.browserSession.pages.getInfo(pageId)
        if (!page) return []
        this.memberSet(run.conversationId).add(page.tabId)
        if (!run.homeTabIds.includes(page.tabId)) {
          this.openedSet(run.conversationId).add(page.tabId)
        }
        // Opened inside the group already (placementFor): nothing to do.
        return group && page.groupId === group.groupId ? [] : [page.tabId]
      })
      if (tabIds.length > 0) await this.ensureGrouped(run, tabIds)
    }).catch((error) => {
      logger.warn('Agent tab grouping failed', {
        conversationId: run.conversationId,
        error: errorText(error),
      })
    })
  }

  /**
   * The tabs linked in the assistant window right now. Newly linked tabs join
   * the conversation's group; tabs no longer linked leave it, and the run no
   * longer drives them (isUnlinked) until they are linked again.
   *
   * @param was the tabs that panel had linked before. Another panel of the
   * conversation may have linked others: only the difference counts then.
   */
  setLinkedTabs(
    conversationId: string,
    tabIds: readonly number[],
    was?: readonly number[],
  ): void {
    const previous = this.linked.get(conversationId) ?? new Set<number>()
    const unlinked = this.unlinked.get(conversationId) ?? new Set<number>()
    const removed = [...(was ?? previous)].filter(
      (tabId) => !tabIds.includes(tabId),
    )
    const next = new Set(tabIds)
    if (was) {
      for (const tabId of was) next.delete(tabId)
      for (const tabId of previous) next.add(tabId)
      for (const tabId of removed) next.delete(tabId)
    }
    for (const tabId of removed) unlinked.add(tabId)
    for (const tabId of next) unlinked.delete(tabId)
    this.linked.set(conversationId, next)
    this.unlinked.set(conversationId, unlinked)

    const members = this.memberSet(conversationId)
    const opened = this.openedSet(conversationId)
    const seen = this.seenSet(conversationId)
    for (const tabId of removed) {
      members.delete(tabId)
      opened.delete(tabId)
      seen.delete(tabId)
    }
    for (const tabId of next) members.add(tabId)

    const added = [...next].filter((tabId) => !previous.has(tabId))
    if (added.length === 0 && removed.length === 0) return
    void this.enqueue(conversationId, () =>
      this.syncLinked(conversationId, added, removed),
    ).catch((error) => {
      logger.warn('Agent tab group link update failed', {
        conversationId,
        error: errorText(error),
      })
    })
  }

  /**
   * After each of the run's steps: a tab that entered the group during the
   * step was opened by the run (a link it clicked) and belongs. Detached.
   */
  adoptOpened(run: ActiveConversationRun): void {
    const state = this.groups.get(run.conversationId)
    if (!state || !run.panelsVisible) return
    void this.enqueue(run.conversationId, async () => {
      const group = await this.resolveGroup(run.conversationId, state)
      if (!group) return
      const members = this.memberSet(run.conversationId)
      const opened = this.openedSet(run.conversationId)
      for (const tabId of group.tabIds) {
        if (!members.has(tabId) && !run.homeTabIds.includes(tabId)) {
          opened.add(tabId)
        }
        members.add(tabId)
      }
    }).catch(() => undefined)
  }

  /**
   * The tabs this conversation's runs opened themselves, never a
   * tab another conversation or the user opened. The assistant window keeps
   * these after a run (useRunTabs).
   */
  openedTabs(conversationId: string): number[] {
    return [...(this.opened.get(conversationId) ?? [])]
  }

  /** The title of the conversation's group, if it has one. */
  groupTitle(conversationId: string): string | undefined {
    return (
      this.groups.get(conversationId)?.title ?? this.titles.get(conversationId)
    )
  }

  /**
   * The open tabs of the conversation's group. A group that came back with
   * new ids (Sumo restarted, or the user reopened it) is found by its title.
   */
  groupTabs(conversationId: string): Promise<number[]> {
    return this.enqueue(conversationId, async () => {
      const known = this.groups.get(conversationId)
      let group = known && (await this.resolveGroup(conversationId, known))
      if (!group) {
        const found = await this.recover(conversationId, [])
        group = found && (await this.resolveGroup(conversationId, found))
      }
      return group ? [...group.tabIds] : []
    })
  }

  /** True when the user unlinked this tab from the conversation. */
  isUnlinked(conversationId: string, tabId: number): boolean {
    return this.unlinked.get(conversationId)?.has(tabId) ?? false
  }

  private memberSet(conversationId: string): Set<number> {
    let members = this.members.get(conversationId)
    if (!members) {
      members = new Set()
      this.members.set(conversationId, members)
    }
    return members
  }

  private openedSet(conversationId: string): Set<number> {
    let opened = this.opened.get(conversationId)
    if (!opened) {
      opened = new Set()
      this.opened.set(conversationId, opened)
    }
    return opened
  }

  /**
   * Before each of the run's steps: a tab that entered the group since the
   * last step was opened by hand (Chrome puts a link opened from a grouped tab
   * into its group); it never joins unless linked, so it leaves the group.
   */
  private async ejectStrangers(
    conversationId: string,
  ): Promise<GroupState | undefined> {
    const state = this.groups.get(conversationId)
    if (!state) return undefined
    const group = await this.resolveGroup(conversationId, state)
    if (!group) return group === null ? state : undefined
    const members = this.memberSet(conversationId)
    const strangers = group.tabIds.filter((tabId) => !members.has(tabId))
    if (strangers.length > 0) {
      await this.cdp('Browser.removeTabsFromGroup', { tabIds: strangers })
    }
    return state
  }

  private enqueue<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve()
    const queued = previous.catch(() => undefined).then(work)
    this.queues.set(key, queued)
    void queued
      .catch(() => undefined)
      .finally(() => {
        if (this.queues.get(key) === queued) this.queues.delete(key)
      })
    return queued
  }

  private async ensureGrouped(
    run: ActiveConversationRun,
    extraTabIds: readonly number[],
  ): Promise<GroupState | undefined> {
    const key = run.conversationId
    let existing = this.groups.get(key)
    if (!existing) {
      // After a restart: the conversation's group from before, if Chrome
      // brought it back.
      const recovered = await this.recover(key, [
        ...run.homeTabIds,
        ...run.linkedTabIds,
        ...(this.linked.get(key) ?? []),
        ...extraTabIds,
      ])
      if (recovered === null) throw new Error('tab groups could not be listed')
      existing = recovered
    }
    // Read the group first: a tab dragged out of it since the last look is
    // unlinked before the wanted list is made, so it is not pulled back.
    const found = existing ? await this.resolveGroup(key, existing) : undefined
    // A user may delete the group between agent calls. Only forget it after
    // the authoritative list confirms it is gone.
    if (found === null) throw new Error('tab groups could not be listed')
    if (existing && !found) this.groups.delete(key)
    const wanted = [
      ...new Set([
        ...run.homeTabIds,
        ...run.linkedTabIds,
        ...(this.linked.get(key) ?? []),
        ...extraTabIds,
      ]),
    ].filter(
      (tabId) => !this.isUnlinked(key, tabId) || extraTabIds.includes(tabId),
    )
    const members = this.memberSet(key)
    for (const tabId of wanted) members.add(tabId)
    if (existing && found) {
      await this.addToGroup(
        found,
        wanted.filter((tabId) => !found.tabIds.includes(tabId)),
      )
      const strangers = found.tabIds.filter((tabId) => !members.has(tabId))
      if (strangers.length > 0) {
        await this.cdp('Browser.removeTabsFromGroup', { tabIds: strangers })
      }
      if (run.homeTabIds.every((tabId) => found.tabIds.includes(tabId))) {
        existing.runId = run.runId
      }
      return existing
    }

    const presentation = run.tabGroup
    if (!presentation || wanted.length === 0) return undefined
    // The start tab goes first; the rest join it in its window.
    const windows = await this.tabWindows(wanted)
    const first = wanted.find((tabId) => windows.has(tabId))
    if (first === undefined) return undefined
    const windowId = windows.get(first)
    // One name per conversation, kept across runs and restarts.
    const title = this.titles.get(key) ?? presentation.title
    const created = asRecord(
      asRecord(
        await this.cdp('Browser.createTabGroup', {
          tabIds: [first],
          title,
        }),
      )?.group,
    )
    const groupId =
      typeof created?.groupId === 'string' ? created.groupId : undefined
    if (!groupId) throw new Error('createTabGroup returned no groupId')
    const state: GroupState = {
      groupId,
      title,
      ...(windowId !== undefined && { windowId }),
    }
    this.groups.set(key, state)
    this.titles.set(key, title)
    const rest = await this.addToGroup(
      { groupId, windowId, tabIds: [first] },
      wanted.filter((tabId) => tabId !== first && windows.has(tabId)),
    )
    const seen = this.seenSet(key)
    for (const tabId of [first, ...rest]) seen.add(tabId)
    if (
      run.homeTabIds.every((tabId) => tabId === first || rest.includes(tabId))
    ) {
      state.runId = run.runId
    }

    // `createTabGroup` cannot set a color, so set it in a second best-effort
    // operation: one no other group in this window has, so two runs side by
    // side never read as one group.
    const others = ((await this.listGroups()) ?? []).filter(
      (group) => group.groupId !== groupId && group.windowId === windowId,
    )
    const used = new Set(others.map((group) => group.color))
    const color =
      GROUP_COLOR_ORDER.find((candidate) => !used.has(candidate)) ??
      colorForKey(key)
    await this.cdp('Browser.updateTabGroup', { groupId, color }).catch(
      (error) => {
        logger.warn('Agent tab group color update failed', {
          conversationId: key,
          groupId,
          color,
          error: errorText(error),
        })
      },
    )
    return state
  }

  private async syncLinked(
    conversationId: string,
    added: readonly number[],
    removed: readonly number[],
  ): Promise<void> {
    const state =
      this.groups.get(conversationId) ??
      (await this.recover(conversationId, [
        ...(this.linked.get(conversationId) ?? []),
        ...removed,
      ]))
    if (!state) return
    const group = await this.resolveGroup(conversationId, state)
    if (!group) return
    await this.addToGroup(
      group,
      added.filter((tabId) => !group.tabIds.includes(tabId)),
    )
    const leaving = removed.filter((tabId) => group.tabIds.includes(tabId))
    if (leaving.length > 0) {
      await this.cdp('Browser.removeTabsFromGroup', { tabIds: leaving })
    }
  }

  /**
   * Adds the open tabs to the group and returns those that joined. A tab in
   * another window moves to the group's window first: a tab of the
   * conversation is inside its group, so it goes where the group goes.
   * One that cannot move (another profile, a Tor window) stays out.
   */
  private async addToGroup(
    group: GroupInfo,
    tabIds: readonly number[],
  ): Promise<number[]> {
    if (tabIds.length === 0) return []
    const windows = await this.tabWindows(tabIds)
    const joining: number[] = []
    for (const tabId of tabIds) {
      if (!windows.has(tabId)) continue
      const windowId = windows.get(tabId)
      if (group.windowId !== undefined && windowId !== group.windowId) {
        try {
          await this.cdp('Browser.moveTab', {
            tabId,
            windowId: group.windowId,
          })
        } catch (error) {
          logger.warn('A tab could not move to the agent tab group window', {
            tabId,
            error: errorText(error),
          })
          continue
        }
      }
      joining.push(tabId)
    }
    if (joining.length === 0) return []
    await this.cdp('Browser.addTabsToGroup', {
      groupId: group.groupId,
      tabIds: joining,
    })
    return joining
  }

  /**
   * After a restart: the conversation's group as Chrome brought it back,
   * found by its saved title: the one holding one of these tabs, else the
   * only one with that title, which goes to the newest conversation of that
   * title when no other has it. Its tabs are
   * the conversation's again. Undefined when there is none, null when the
   * groups could not be listed.
   */
  private async recover(
    conversationId: string,
    tabIds: readonly number[],
  ): Promise<GroupState | undefined | null> {
    const title = this.titles.get(conversationId)
    if (title === undefined) return undefined
    const groups = await this.listGroups()
    if (!groups) return null
    const claimed = new Set(
      [...this.groups.values()].map((state) => state.groupId),
    )
    const named = groups.filter(
      (group) => group.title === title && !claimed.has(group.groupId),
    )
    const group =
      named.find((candidate) =>
        candidate.tabIds.some((tabId) => tabIds.includes(tabId)),
      ) ??
      (named.length === 1 && this.titles.newest(title) === conversationId
        ? named[0]
        : undefined)
    if (!group) return undefined
    const state: GroupState = {
      groupId: group.groupId,
      title,
      ...(group.windowId !== undefined && { windowId: group.windowId }),
    }
    this.groups.set(conversationId, state)
    const members = this.memberSet(conversationId)
    const seen = this.seenSet(conversationId)
    for (const tabId of group.tabIds) {
      members.add(tabId)
      seen.add(tabId)
    }
    logger.info('Found the agent tab group again after a restart', {
      conversationId,
      groupId: group.groupId,
    })
    return state
  }

  /** Open tabs' windows, by tab id (every tab, the assistant's own pages too). */
  private async tabWindows(
    tabIds: readonly number[],
  ): Promise<Map<number, number | undefined>> {
    const tabs = asRecord(await this.cdp('Browser.getTabs', {}))?.tabs
    const windows = new Map<number, number | undefined>()
    if (!Array.isArray(tabs)) return windows
    for (const tab of tabs) {
      const info = asRecord(tab)
      const tabId = info?.tabId
      if (typeof tabId !== 'number' || !tabIds.includes(tabId)) continue
      windows.set(
        tabId,
        typeof info?.windowId === 'number' ? info.windowId : undefined,
      )
    }
    return windows
  }

  /** Every tab group, or null when the list failed. */
  private async listGroups(): Promise<GroupInfo[] | null> {
    try {
      const groups = asRecord(
        await this.cdp('Browser.getTabGroups', {}),
      )?.groups
      if (!Array.isArray(groups)) return null
      return groups.flatMap((entry) => {
        const group = asRecord(entry)
        if (typeof group?.groupId !== 'string') return []
        return [
          {
            groupId: group.groupId,
            ...(typeof group.windowId === 'number' && {
              windowId: group.windowId,
            }),
            tabIds: Array.isArray(group.tabIds)
              ? group.tabIds.filter(
                  (id): id is number => typeof id === 'number',
                )
              : [],
            ...(typeof group.title === 'string' && { title: group.title }),
            ...(typeof group.color === 'string' && { color: group.color }),
          },
        ]
      })
    } catch {
      return null
    }
  }

  /**
   * The conversation's group now: undefined when it is gone, null when the
   * list failed. A group dragged to another window can come back under a new
   * id: the group with its title that holds one of its tabs is it. Its
   * window is read each time, so the run's next tabs open where it is now.
   * Member tabs no longer in it were dragged out and leave the conversation.
   */
  private async resolveGroup(
    conversationId: string,
    state: GroupState,
  ): Promise<GroupInfo | undefined | null> {
    const groups = await this.listGroups()
    if (!groups) return null
    const members = this.memberSet(conversationId)
    const group =
      groups.find((candidate) => candidate.groupId === state.groupId) ??
      groups.find(
        (candidate) =>
          state.title !== undefined &&
          candidate.title === state.title &&
          candidate.tabIds.some((tabId) => members.has(tabId)),
      )
    if (!group) return undefined
    state.groupId = group.groupId
    if (group.windowId !== undefined) state.windowId = group.windowId
    await this.noteDepartures(conversationId, group, groups)
    return group
  }

  /**
   * A member tab seen in the group that is now outside it (and
   * still open, and not in a group of the same title, the same group moved)
   * was dragged out by the user: it leaves the conversation.
   */
  private async noteDepartures(
    conversationId: string,
    group: GroupInfo,
    groups: readonly GroupInfo[],
  ): Promise<void> {
    const seen = this.seenSet(conversationId)
    const members = this.memberSet(conversationId)
    const departed = [...seen].filter(
      (tabId) =>
        !group.tabIds.includes(tabId) &&
        !groups.some(
          (other) =>
            other.title === group.title && other.tabIds.includes(tabId),
        ),
    )
    if (departed.length > 0) {
      const open = await this.tabWindows(departed)
      for (const tabId of departed) {
        seen.delete(tabId)
        if (open.has(tabId) && members.has(tabId)) {
          this.unlink(conversationId, tabId)
        }
      }
    }
    for (const tabId of group.tabIds) {
      if (members.has(tabId)) seen.add(tabId)
    }
  }

  /** The tab leaves the conversation: out of its tabs, no longer driven. */
  private unlink(conversationId: string, tabId: number): void {
    this.memberSet(conversationId).delete(tabId)
    this.openedSet(conversationId).delete(tabId)
    this.seenSet(conversationId).delete(tabId)
    this.linked.get(conversationId)?.delete(tabId)
    let unlinked = this.unlinked.get(conversationId)
    if (!unlinked) {
      unlinked = new Set()
      this.unlinked.set(conversationId, unlinked)
    }
    unlinked.add(tabId)
    logger.info('A tab was dragged out of the agent tab group', {
      conversationId,
      tabId,
    })
  }

  private seenSet(conversationId: string): Set<number> {
    let seen = this.seen.get(conversationId)
    if (!seen) {
      seen = new Set()
      this.seen.set(conversationId, seen)
    }
    return seen
  }

  private async cdp(
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${method} timed out`)),
        GROUP_OPERATION_TIMEOUT_MS,
      )
    })
    try {
      return await Promise.race([
        this.browserSession.cdp(method, params),
        timeout,
      ])
    } finally {
      clearTimeout(timer)
    }
  }
}

function placement(state: GroupState): TabPlacement {
  return {
    defaultTabGroupId: state.groupId,
    ...(state.windowId !== undefined && { defaultWindowId: state.windowId }),
  }
}

function colorForKey(value: string): (typeof TAB_GROUP_COLORS)[number] {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash =
      (hash +
        ((hash << 1) +
          (hash << 4) +
          (hash << 7) +
          (hash << 8) +
          (hash << 24))) >>>
      0
  }
  return TAB_GROUP_COLORS[hash % TAB_GROUP_COLORS.length] ?? 'grey'
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
