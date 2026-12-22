/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import { ConversationPanelBroker } from './conversationPanelBroker'
import { tabsForConversation } from './running-conversations'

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
