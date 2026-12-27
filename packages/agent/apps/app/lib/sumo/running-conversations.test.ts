/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it, mock } from 'bun:test'
import { ConversationPanelBroker } from './conversationPanelBroker'

mock.module('@/modules/sumo/agent-server-url.helpers', () => ({
  resolveAgentServerUrl: async () => 'http://127.0.0.1:9000',
}))

const { openThread, openThreadTab, tabsForConversation } = await import(
  './running-conversations'
)

describe('running threads in history (bug list A4, A6)', () => {
  it("lists a thread's tabs, the running one first", () => {
    const views = {
      '7': {
        tabId: 7,
        conversationId: 'c1',
        runId: 'r0',
        status: 'completed' as const,
      },
      '9': {
        tabId: 9,
        conversationId: 'c1',
        runId: 'r1',
        status: 'running' as const,
      },
      '3': {
        tabId: 3,
        conversationId: 'c2',
        runId: 'r2',
        status: 'running' as const,
      },
    }
    expect(tabsForConversation(views, 'c1')).toEqual([9, 7])
    expect(tabsForConversation(views, 'none')).toEqual([])
  })

  it('the broker stores every running turn, panel tab or not; each run its own mark', async () => {
    let running: Array<{ conversationId: string; runId: string }> = []
    let stored = {}
    const broker = new ConversationPanelBroker({
      resolveServerUrl: async () => 'http://127.0.0.1:9000',
      fetch: async () => new Response(),
      getTab: async (tabId) => ({ id: tabId, windowId: 1 }),
      openPanel: async () => {},
      readViews: async () => ({ ...stored }),
      writeViews: async (next) => {
        stored = next
      },
      writeRunning: async (next) => {
        running = next
      },
      sendGlow: () => {},
      hasShownConfetti: async () => true,
      markConfettiShown: async () => {},
    })
    await broker.reconcile({
      assignments: [
        { tabId: 4, conversationId: 'a', runId: 'ra', status: 'running' },
      ],
      running: [
        { conversationId: 'a', runId: 'ra' },
        { conversationId: 'b', runId: 'rb' },
      ],
    })
    expect(running.map((run) => run.conversationId)).toEqual(['a', 'b'])
    // The run ends: its mark goes.
    await broker.reconcile({
      assignments: [
        { tabId: 4, conversationId: 'a', runId: 'ra', status: 'completed' },
      ],
      running: [{ conversationId: 'b', runId: 'rb' }],
    })
    expect(running.map((run) => run.conversationId)).toEqual(['b'])
  })
})

describe('opening a thread from history', () => {
  const realChrome = (globalThis as { chrome?: unknown }).chrome
  afterEach(() => {
    ;(globalThis as { chrome?: unknown }).chrome = realChrome
  })

  function browserWith(open: number[]) {
    const shown: number[] = []
    const focused: number[] = []
    ;(globalThis as { chrome?: unknown }).chrome = {
      sidePanel: { open: async () => {} },
      tabs: {
        update: async (tabId: number) => {
          if (!open.includes(tabId)) throw new Error('No tab with id')
          shown.push(tabId)
          return { id: tabId, windowId: 100 + tabId }
        },
      },
      windows: { update: async (id: number) => focused.push(id) },
    }
    return { shown, focused }
  }

  it('brings up the tab a finished thread worked in, and its window', async () => {
    const views = {
      '7': {
        tabId: 7,
        conversationId: 'c1',
        runId: 'r0',
        status: 'completed' as const,
      },
    }
    const browser = browserWith([3, 7])

    expect(await openThreadTab(tabsForConversation(views, 'c1'))).toBe(true)
    expect(browser.shown).toEqual([7])
    expect(browser.focused).toEqual([107])
  })

  it('asks the server for its tabs only when it knows none that is open', async () => {
    const realFetch = globalThis.fetch
    const asked: string[] = []
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method} ${new URL(url).pathname}`)
      return Response.json({ tabIds: [21, 22] })
    }) as unknown as typeof fetch
    try {
      const browser = browserWith([7, 22])
      expect(await openThread('c1', [7])).toBe(true)
      expect(asked).toEqual([])
      // After a restart: the ids it had are gone, the tabs came back with new ones.
      expect(await openThread('c1', [3])).toBe(true)
      expect(asked).toEqual(['POST /chat/c1/find-tabs'])
      expect(browser.shown).toEqual([7, 22])
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('takes the next of its tabs when one was closed, and none when all were', async () => {
    const browser = browserWith([9])

    expect(await openThreadTab([7, 9])).toBe(true)
    expect(browser.shown).toEqual([9])
    expect(await openThreadTab([7])).toBe(false)
    expect(await openThreadTab([])).toBe(false)
    expect(browser.shown).toEqual([9])
  })
})
