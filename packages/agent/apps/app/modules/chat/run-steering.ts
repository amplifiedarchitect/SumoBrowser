/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the panel's side of a running turn.
 * - A message sent while a turn runs goes into it (POST /chat/:id/steer)
 *   instead of being refused; a change of course is confirmed first.
 * - A 409 "turn running" is never shown: the panel steers and reattaches.
 * - Try again goes on from a turn that did work.
 * Server side: agent/turn-steering.ts, api/services/conversation-runs.ts.
 */

import type { UIMessage } from 'ai'

export type SteerIntent = 'add' | 'pivot'

/** What the panel shows for the Try again message (server: RESUME_TURN_TEXT). */
export const RESUME_TURN_TEXT = 'Continue from where it stopped.'

const NOTES = [
  '(This turn did not finish: the assistant stopped before its answer. Send a message to continue.)',
  '(Stopped by the user before it finished. Do not resume it unless the user asks.)',
]

const PIVOT =
  /\b(stop|instead|cancel|scratch that|forget (it|that|about)|never ?mind|change of plans?|don'?t do|do not do|wrong|not that|abort|start over)\b/i

/** The panel's guess at a mid-run message's intent; a pivot is confirmed by the user. */
export function guessSteerIntent(text: string): SteerIntent {
  return PIVOT.test(text) ? 'pivot' : 'add'
}

/** True when a reply did any work (a tool call that ran, or words beyond a note). */
export function replyHasWork(message: UIMessage | undefined): boolean {
  if (message?.role !== 'assistant') return false
  return message.parts.some((part) => {
    if (part.type === 'text') {
      const text = part.text.trim()
      return text.length > 0 && !NOTES.includes(text)
    }
    const state = (part as { state?: unknown }).state
    return state === 'output-available' || state === 'output-error'
  })
}

/** How many times one turn goes on by itself after its stream was lost. */
export const MAX_AUTO_RESUMES = 3

/**
 * True when the view lost its stream to the server itself (a server that was
 * killed or restarted mid-run, a dropped connection), never for an error the
 * server or the model reported: those wait for the user's Try again.
 */
export function isLostStream(error: Error | null | undefined): boolean {
  if (!error) return false
  return /network ?error|failed to fetch|load failed|err_connection|connection (?:reset|refused|closed)|terminated|socket hang up/i.test(
    error.message,
  )
}

export interface TurnRunningError {
  runId?: string
  steerable: boolean
}

/** The server's 409 for a second message while a turn runs, if this is one. */
export function parseTurnRunning(
  error: Error | null | undefined,
): TurnRunningError | undefined {
  if (!error) return undefined
  const start = error.message.indexOf('{')
  if (start < 0) return undefined
  try {
    const body = JSON.parse(error.message.slice(start)) as {
      code?: unknown
      runId?: unknown
      steerable?: unknown
    }
    if (body.code !== 'turn_running') return undefined
    return {
      runId: typeof body.runId === 'string' ? body.runId : undefined,
      steerable: body.steerable !== false,
    }
  } catch {
    return undefined
  }
}

/**
 * Sends a message into the running turn. False when no turn takes it (it
 * ended meanwhile, or an external agent runs it): send it normally then.
 */
export async function postSteer(
  serverUrl: string,
  conversationId: string,
  text: string,
  intent: SteerIntent,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const response = await fetchImpl(
    `${serverUrl}/chat/${encodeURIComponent(conversationId)}/steer`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, intent }),
    },
  )
  return response.ok
}

export interface SteerPartData {
  text: string
  intent: SteerIntent
  status: 'queued' | 'delivered'
  step?: number
}

/** Notes of a finished turn that never reached a step: the panel sends them as the next message. */
export function undeliveredSteerTexts(
  message: UIMessage | undefined,
): string[] {
  if (message?.role !== 'assistant') return []
  return message.parts
    .filter((part) => part.type === 'data-steer')
    .map((part) => (part as { data?: SteerPartData }).data)
    .filter((data): data is SteerPartData => data?.status === 'queued')
    .map((data) => data.text)
}
