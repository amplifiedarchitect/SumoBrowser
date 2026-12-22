/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: holds the steps that wait for the user's approval (policy.ts) until the
 * chat panel answers. One place decides: the browser-tool dispatch and the
 * shell tool both ask here. A conversation with no task scope gets the most
 * restrictive one (everything that can ask, asks).
 */

import { errorResult, type ToolResult } from '@sumo/browser-mcp/tools/framework'
import {
  type AutoVerdict,
  buildTaskScope,
  type ConsentAsk,
  type ConsentMode,
  type ConsentVerdict,
  grantFor,
  type TaskScope,
  type TaskScopeInput,
} from './policy'

/**
 * Steps from MCP clients outside Sumo's chat (another app's agent driving
 * Sumo) wait under this id and are answered in Sumo's chat panel. Such a
 * client has no user message, so nothing is in its scope until the user
 * allows it; an "Allow ... for this task" there lasts until the server stops.
 */
export const OUTSIDE_AGENTS_ID = '00000000-0000-4000-8000-000000000000'

/** How long a step waits for an answer before it counts as a no. */
export const CONSENT_TIMEOUT_MS = 5 * 60_000

/** How long a hand-off waits for the user (a login or a CAPTCHA takes a while). */
export const HANDOFF_TIMEOUT_MS = 15 * 60_000

export type HandOffOutcome = 'done' | 'declined' | 'timeout' | 'stopped'

export type ConsentChoice = 'once' | 'task' | 'deny'

export interface PendingConsent {
  id: string
  conversationId: string
  ask: ConsentAsk
  /** The card may offer "Allow for this task". */
  taskWide: boolean
  createdAt: number
}

type WaitOutcome = ConsentChoice | 'timeout' | 'stopped' | { refused: string }

interface PendingRecord extends PendingConsent {
  /** What Auto decides for this step, if the user switches while it waits. */
  auto: AutoVerdict
  resolve: (outcome: WaitOutcome) => void
}

export class ConsentBroker {
  private readonly scopes = new Map<string, TaskScope>()
  private readonly pending = new Map<string, PendingRecord>()

  constructor(private readonly timeoutMs = CONSENT_TIMEOUT_MS) {}

  /** True when this server holds the conversation's task (a restarted server holds none). */
  hasTask(conversationId: string): boolean {
    return this.scopes.has(conversationId)
  }

  /** A new message from the user starts a new task: a fresh scope. */
  beginTask(conversationId: string, input: TaskScopeInput): void {
    const scope = buildTaskScope(input)
    if (conversationId === OUTSIDE_AGENTS_ID) scope.mode = 'manual'
    this.scopes.set(conversationId, scope)
  }

  /**
   * The user flipped the Manual / Auto / Social media switch during a run: the
   * next step reads it, and a card waiting when it leaves Manual ends the way
   * Auto decides it (it runs, or the
   * model reads why not). Other apps' agents keep Manual. False when the
   * conversation has no task yet (its next message carries the mode).
   */
  setMode(conversationId: string, mode: ConsentMode): boolean {
    if (conversationId === OUTSIDE_AGENTS_ID) return false
    const scope = this.scopes.get(conversationId)
    if (!scope) return false
    scope.mode = mode
    if (mode === 'manual') return true
    for (const record of [...this.pending.values()]) {
      if (record.conversationId !== conversationId) continue
      // A hand-off waits for the person, whatever the switch says.
      if (record.ask.kind === 'handoff') continue
      record.resolve(
        record.auto.verdict === 'allow'
          ? 'once'
          : { refused: record.auto.reason },
      )
    }
    return true
  }

  scope(conversationId: string | undefined): TaskScope {
    const kept = conversationId ? this.scopes.get(conversationId) : undefined
    if (kept) return kept
    const empty = buildTaskScope({ message: '', pageUrls: [] })
    // Outside agents never start a task: their one scope keeps its grants.
    if (conversationId === OUTSIDE_AGENTS_ID)
      this.scopes.set(conversationId, empty)
    return empty
  }

  /** The conversation is gone: its waiting steps end as a no. */
  endConversation(conversationId: string): void {
    this.scopes.delete(conversationId)
    for (const record of [...this.pending.values()]) {
      if (record.conversationId === conversationId) record.resolve('stopped')
    }
  }

  list(conversationId: string): PendingConsent[] {
    return [...this.pending.values()]
      .filter((record) => record.conversationId === conversationId)
      .map(({ resolve: _resolve, auto: _auto, ...record }) => record)
  }

  /** The user's answer from the panel; false when nothing waits under that id. */
  decide(conversationId: string, id: string, choice: ConsentChoice): boolean {
    const record = this.pending.get(id)
    if (!record || record.conversationId !== conversationId) return false
    record.resolve(choice)
    return true
  }

  /**
   * Turns a verdict into a go (null) or a tool error the model reads. An ask
   * waits for the user's answer, the Stop button, or the timeout.
   */
  async settle(
    conversationId: string | undefined,
    verdict: ConsentVerdict,
    signal?: AbortSignal,
  ): Promise<ToolResult | null> {
    if (verdict.verdict === 'allow') return null
    if (verdict.verdict === 'refuse') return errorResult(verdict.reason)
    if (!conversationId) {
      return errorResult(
        `${verdict.ask.title} needs the user's OK, and this call has no chat to ask in.`,
      )
    }
    const choice = await this.wait(
      conversationId,
      verdict.ask,
      verdict.auto,
      signal,
    )
    if (typeof choice === 'object') return errorResult(choice.refused)
    if (choice === 'once' || choice === 'task') {
      if (choice === 'task') {
        const grant = grantFor(verdict.ask)
        if (grant) this.scopes.get(conversationId)?.grants.add(grant)
      }
      return null
    }
    return errorResult(refusalText(verdict.ask, choice))
  }

  /**
   * The run waits while the user does what only they can (a login, a CAPTCHA,
   * a code) in the named tab; the card's Done continues the same task.
   */
  async handOff(
    conversationId: string,
    ask: ConsentAsk,
    signal?: AbortSignal,
  ): Promise<HandOffOutcome> {
    const outcome = await this.wait(
      conversationId,
      { ...ask, kind: 'handoff' },
      { verdict: 'refuse', reason: 'A hand-off waits for the user.' },
      signal,
      HANDOFF_TIMEOUT_MS,
    )
    if (outcome === 'once' || outcome === 'task') return 'done'
    if (outcome === 'timeout' || outcome === 'stopped') return outcome
    return 'declined'
  }

  /** settle() for a tool outside the browser dispatch: a refusal text or null. */
  async settleText(
    conversationId: string | undefined,
    verdict: ConsentVerdict,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const result = await this.settle(conversationId, verdict, signal)
    if (!result) return null
    return result.content
      .map((item) => (item.type === 'text' ? item.text : ''))
      .join('\n')
  }

  private wait(
    conversationId: string,
    ask: ConsentAsk,
    auto: AutoVerdict,
    signal?: AbortSignal,
    timeoutMs = this.timeoutMs,
  ): Promise<WaitOutcome> {
    if (signal?.aborted) return Promise.resolve('stopped')
    return new Promise((resolvePromise) => {
      const id = crypto.randomUUID()
      let timer: ReturnType<typeof setTimeout> | undefined
      const onAbort = () => finish('stopped')
      const finish = (choice: WaitOutcome) => {
        if (!this.pending.delete(id)) return
        if (timer) clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolvePromise(choice)
      }
      this.pending.set(id, {
        id,
        conversationId,
        ask,
        auto,
        taskWide: ask.kind !== 'handoff' && grantFor(ask) !== undefined,
        createdAt: Date.now(),
        resolve: finish,
      })
      timer = setTimeout(() => finish('timeout'), timeoutMs)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }
}

function refusalText(
  ask: ConsentAsk,
  outcome: 'deny' | 'timeout' | 'stopped',
): string {
  if (outcome === 'timeout') {
    return `No answer from the user to "${ask.title}" in ${CONSENT_TIMEOUT_MS / 60_000} minutes, so it did not happen. Tell the user what you were going to do and why.`
  }
  if (outcome === 'stopped') return `Stopped by the user: ${ask.title}.`
  return `The user said no to "${ask.title}". Do not try another way to do it. If the task needs it, tell the user what you wanted to do and why, and wait for their reply.`
}
