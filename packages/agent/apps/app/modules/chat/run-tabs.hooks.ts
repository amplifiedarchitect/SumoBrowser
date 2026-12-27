import { type Dispatch, type SetStateAction, useEffect, useRef } from 'react'
import { isWorkableTab } from '@/components/elements/available-tabs.hooks'
import { resolveAgentServerUrl } from '@/modules/sumo/agent-server-url.helpers'

/**
 * Sumo: the tabs a run was given or opened stay attached
 * after it, so Attach Tabs shows them ticked at the top of its list and the
 * next message carries them. When the run ends, the tabs it opened itself are
 * added, as the server knows them (never every tab created while it
 * worked, which took other conversations' tabs); closed tabs drop out and every
 * kept tab is read again for its current address and title.
 */
export function useRunTabs(
  conversationId: string | undefined,
  status: string,
  setAttachedTabs: Dispatch<SetStateAction<chrome.tabs.Tab[]>>,
): void {
  const running = status === 'submitted' || status === 'streaming'
  const wasRunning = useRef(false)

  useEffect(() => {
    const ended = wasRunning.current && !running
    wasRunning.current = running
    if (!ended) return
    let cancelled = false
    void (async () => {
      const openedIds = conversationId
        ? (await runTabs(conversationId)).tabIds
        : []
      if (cancelled) return
      setAttachedTabs((given) => {
        const ids = [...given.map((t) => t.id), ...openedIds].filter(
          (id, i, all): id is number =>
            id !== undefined && all.indexOf(id) === i,
        )
        Promise.all(
          ids.map((id) => chrome.tabs.get(id).catch(() => null)),
        ).then((tabs) => {
          if (cancelled) return
          setAttachedTabs(
            tabs.filter((t): t is chrome.tabs.Tab => !!t && isWorkableTab(t)),
          )
        })
        return given
      })
    })()
    return () => {
      cancelled = true
    }
  }, [conversationId, running, setAttachedTabs])
}

/** The conversation's run tabs as the server knows them. */
async function runTabs(
  conversationId: string,
): Promise<{ tabIds: number[]; groupTitle?: string }> {
  try {
    const serverUrl = await resolveAgentServerUrl()
    const response = await fetch(
      `${serverUrl}/chat/${encodeURIComponent(conversationId)}/run-tabs`,
    )
    if (!response.ok) return { tabIds: [] }
    const body = (await response.json()) as {
      tabIds?: unknown
      groupTitle?: unknown
    }
    return {
      tabIds: Array.isArray(body.tabIds)
        ? body.tabIds.filter((id): id is number => typeof id === 'number')
        : [],
      ...(typeof body.groupTitle === 'string' && {
        groupTitle: body.groupTitle,
      }),
    }
  } catch {
    return { tabIds: [] }
  }
}

/** The tabs a panel last had linked, and in which conversation. */
interface LinkedTabs {
  conversationId: string
  tabIds: number[]
}

/**
 * What the user changed in this panel; undefined when it only shows the
 * conversation. The tab a panel opens in is ticked by itself, which links and
 * unlinks nothing: the conversation may be at work in other tabs.
 */
export function linkedTabsChange(
  before: LinkedTabs | undefined,
  now: LinkedTabs,
): { tabIds: number[]; was: number[] } | undefined {
  if (before?.conversationId !== now.conversationId) return undefined
  if (before.tabIds.join() === now.tabIds.join()) return undefined
  return { tabIds: now.tabIds, was: before.tabIds }
}

/**
 * Sumo: the server learns each tab the user links or unlinks,
 * mid-run too: a linked tab joins the conversation's tab group, and an
 * unlinked one leaves it and the run no longer drives it.
 *
 * @param tabs undefined until the panel has ticked the tab it opened in.
 */
export function useLinkedTabsSync(
  conversationId: string | undefined,
  tabs: chrome.tabs.Tab[] | undefined,
): void {
  const last = useRef<LinkedTabs>(undefined)
  const key = tabs
    ?.map((tab) => tab.id)
    .filter((id): id is number => id !== undefined)
    .sort((a, b) => a - b)
    .join(',')
  useEffect(() => {
    if (!conversationId || key === undefined) return
    const now = {
      conversationId,
      tabIds: key ? key.split(',').map(Number) : [],
    }
    const change = linkedTabsChange(last.current, now)
    last.current = now
    if (!change) return
    void (async () => {
      const serverUrl = await resolveAgentServerUrl()
      await fetch(
        `${serverUrl}/chat/${encodeURIComponent(conversationId)}/linked-tabs`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(change),
        },
      )
    })().catch(() => undefined)
  }, [conversationId, key])
}

/**
 * Sumo: a tab dragged out of the run's tab group
 * leaves the conversation: it is unticked in Attach Tabs, and the server,
 * told by useLinkedTabsSync, no longer lets the run drive it. A whole group
 * moving to another window is not a tab leaving: the tab's old group must
 * still be there, and its new group (if any) must not carry the same title.
 */
export function useTabsLeavingGroups(
  conversationId: string | undefined,
  tabs: chrome.tabs.Tab[],
  setAttachedTabs: Dispatch<SetStateAction<chrome.tabs.Tab[]>>,
): void {
  const groups = useRef(new Map<number, number>())

  useEffect(() => {
    const next = new Map<number, number>()
    for (const tab of tabs) {
      if (tab.id === undefined) continue
      next.set(tab.id, groups.current.get(tab.id) ?? tab.groupId ?? -1)
    }
    groups.current = next
  }, [tabs])

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const onUpdated = (tabId: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (change.groupId === undefined || !groups.current.has(tabId)) return
      const before = groups.current.get(tabId) ?? -1
      groups.current.set(tabId, change.groupId)
      if (before === -1 || before === change.groupId) return
      // A drag settles within a moment; look once it has.
      const timer = setTimeout(async () => {
        timers.delete(timer)
        const old = await chrome.tabGroups.get(before).catch(() => null)
        if (!old || !conversationId) return
        // Only the run's own group: linking a tab that sat in one of the
        // user's groups moves it into the run's group, which is no leaving.
        const { groupTitle } = await runTabs(conversationId)
        if (!groupTitle || old.title !== groupTitle) return
        const now = await chrome.tabs.get(tabId).catch(() => null)
        if (!now) return
        if (now.groupId !== undefined && now.groupId !== -1) {
          const joined = await chrome.tabGroups
            .get(now.groupId)
            .catch(() => null)
          if (joined && joined.title === old.title) return
        }
        setAttachedTabs((attached) => attached.filter((t) => t.id !== tabId))
      }, 1000)
      timers.add(timer)
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
    return () => {
      chrome.tabs.onUpdated.removeListener(onUpdated)
      for (const timer of timers) clearTimeout(timer)
    }
  }, [conversationId, setAttachedTabs])
}
