/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: which threads are running, and the tabs they work
 * in. History lights its button blue while any runs, marks each running
 * thread with a blue dot, and opening any brings up the tab it works or worked in
 * with its panel (the panel there attaches to the live turn).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { resolveAgentServerUrl } from '@/modules/sumo/agent-server-url.helpers'
import type { ConversationPanelViews } from './conversationPanelStorage'

type Running = Array<{ conversationId: string; runId: string }>

/** The tabs a conversation's panels are in, running ones first. */
export function tabsForConversation(
  views: ConversationPanelViews,
  conversationId: string,
): number[] {
  return Object.values(views)
    .filter((view) => view.conversationId === conversationId)
    .sort(
      (a, b) =>
        Number(b.status === 'running') - Number(a.status === 'running') ||
        a.tabId - b.tabId,
    )
    .map((view) => view.tabId)
}

export function useRunningConversations() {
  const [running, setRunning] = useState<Running>([])
  const [views, setViews] = useState<ConversationPanelViews>({})

  useEffect(() => {
    let live = true
    const stops: Array<() => void> = []
    // Loaded here, not at import: defining a storage item touches extension
    // storage, which a list rendered outside the extension does not have.
    void import('./conversationPanelStorage').then(
      ({ conversationPanelViewsStorage, runningConversationsStorage }) => {
        if (!live) return
        void runningConversationsStorage.getValue().then((value) => {
          if (live) setRunning(value ?? [])
        })
        void conversationPanelViewsStorage.getValue().then((value) => {
          if (live) setViews(value ?? {})
        })
        stops.push(
          runningConversationsStorage.watch((value) => setRunning(value ?? [])),
          conversationPanelViewsStorage.watch((value) => setViews(value ?? {})),
        )
      },
    )
    return () => {
      live = false
      for (const stop of stops) stop()
    }
  }, [])

  const runningIds = useMemo(
    () => new Set(running.map((run) => run.conversationId)),
    [running],
  )
  const tabsFor = useCallback(
    (conversationId: string) => tabsForConversation(views, conversationId),
    [views],
  )
  return { runningIds, tabsFor }
}

/**
 * Opens a thread from history in the tab it works or worked in. With none of
 * `tabIds` open, the server looks for its tab group: after a restart the same
 * tabs have new ids.
 */
export async function openThread(
  conversationId: string,
  tabIds: number[],
): Promise<boolean> {
  return (
    (await openThreadTab(tabIds)) ||
    (await openThreadTab(await findThreadTabs(conversationId)))
  )
}

async function findThreadTabs(conversationId: string): Promise<number[]> {
  try {
    const serverUrl = await resolveAgentServerUrl()
    const response = await fetch(
      `${serverUrl}/chat/${encodeURIComponent(conversationId)}/find-tabs`,
      { method: 'POST' },
    )
    if (!response.ok) return []
    const { tabIds } = (await response.json()) as { tabIds?: unknown }
    return Array.isArray(tabIds)
      ? tabIds.filter((id): id is number => typeof id === 'number')
      : []
  } catch {
    return []
  }
}

/**
 * Brings up the tab a thread works or worked in, with its panel. Called from a
 * click: the panel opens first, while the click still counts as the user's.
 * False when none of its tabs is open any more.
 */
export async function openThreadTab(tabIds: number[]): Promise<boolean> {
  for (const tabId of tabIds) {
    try {
      const opening = chrome.sidePanel?.open?.({ tabId })
      const tab = await chrome.tabs.update(tabId, { active: true })
      if (tab?.windowId !== undefined) {
        await chrome.windows.update(tab.windowId, { focused: true })
      }
      await opening?.catch(() => undefined)
      return true
    } catch {
      // That tab is gone: try the next.
    }
  }
  return false
}
