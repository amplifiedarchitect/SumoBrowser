/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { BrowserSession } from '@sumo/browser-core/core/session'
import type { ActiveConversationRun } from '../conversation-runs'

/**
 * Sumo: a run works in the tab it was sent from. Its
 * first page open loads there instead of in a new tab, unless the run already
 * moved or acted on that page itself (then the open is a real second page,
 * and it opens as a new tab in the run's group). The assistant's own page and
 * other extension pages cannot be driven: they are not in the page list, so
 * the open makes a new tab in the group. Desktop runs only: a phone's lease
 * never passes this (phone-cdp.ts keeps a phone run in one page itself).
 */
export class RunHomePages {
  /** The run that already used its home page, by conversation. */
  private readonly used = new Map<string, string>()

  /** The run moved or acted on this tab: when it is home, later opens are second pages. */
  noteDriven(run: ActiveConversationRun, tabId: number): void {
    if (run.homeTabIds.includes(tabId)) {
      this.used.set(run.conversationId, run.runId)
    }
  }

  /** The home page this open loads in, at most once per run; undefined = a new tab. */
  async take(
    run: ActiveConversationRun,
    pages: Pick<BrowserSession['pages'], 'resolveTabIds'>,
  ): Promise<number | undefined> {
    if (!run.panelsVisible || !run.tabGroup) return undefined
    if (this.used.get(run.conversationId) === run.runId) return undefined
    const tabId = run.homeTabIds[0]
    if (tabId === undefined) return undefined
    this.used.set(run.conversationId, run.runId)
    return (await pages.resolveTabIds([tabId])).get(tabId)
  }
}
