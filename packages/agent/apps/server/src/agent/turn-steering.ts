/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: a message sent while a turn runs is not refused. It
 * is queued on the run (ConversationRuns.steer) and joins the running turn at
 * its next step, here, in prepareStep.
 *
 * An "add" note is extra information: the agent keeps its task and uses it.
 * A "pivot" note (the user confirmed a change of course in the panel) tells
 * the agent to drop its current approach and do what the note says.
 *
 * Every note of the turn rides at the end of each later step's messages:
 * prepareStep's messages are rebuilt from the turn's start each step, so a
 * note added once would be gone from the next step.
 */

import type { ModelMessage } from 'ai'

export type SteerIntent = 'add' | 'pivot'

export interface SteerNote {
  id: string
  text: string
  intent: SteerIntent
}

/** What the model reads for the notes the user sent during the turn. */
export function steeringText(notes: readonly SteerNote[]): string {
  const lines = notes.map((note) =>
    note.intent === 'pivot'
      ? `- CHANGE OF COURSE (the user confirmed it): ${note.text}`
      : `- ${note.text}`,
  )
  const pivot = notes.some((note) => note.intent === 'pivot')
  const rule = pivot
    ? 'The user changed course while you were working: stop the approach you were on and do what the latest CHANGE OF COURSE says. Keep work already done only where it still serves the new goal.'
    : 'The user added this while you were working. Keep going with the current task and use it where it applies. It does not change the goal unless it says so.'
  return `[Sumo: messages from the user during this turn]\n${rule}\n${lines.join('\n')}`
}

/**
 * The steering state of one agent: `prepare` runs in every step's
 * prepareStep. `source` is set by the chat service for the running turn and
 * hands over the notes queued since the last step.
 */
export function createTurnSteering() {
  let notes: SteerNote[] = []
  let source: (() => SteerNote[]) | undefined

  return {
    /** The chat service points this at the running turn (undefined after). */
    setSource(next: (() => SteerNote[]) | undefined): void {
      source = next
      notes = []
    },
    prepare(
      messages: ModelMessage[],
      steps: ReadonlyArray<unknown>,
    ): ModelMessage[] {
      if (steps.length === 0 && !source) notes = []
      const fresh = source?.() ?? []
      if (fresh.length > 0) notes = [...notes, ...fresh]
      if (notes.length === 0) return messages
      return [...messages, { role: 'user', content: steeringText(notes) }]
    },
    /** The notes this turn has taken so far (tests, logs). */
    get notes(): readonly SteerNote[] {
      return notes
    },
  }
}

export type TurnSteering = ReturnType<typeof createTurnSteering>

const PIVOT =
  /\b(stop|instead|cancel|scratch that|forget (it|that|about)|never ?mind|change of plans?|don'?t do|do not do|wrong|not that|abort|start over)\b/i

/**
 * The panel's first guess at a mid-run message's intent. "pivot" is only a
 * guess: the panel asks the user before it sends a note as a change of course.
 */
export function guessSteerIntent(text: string): SteerIntent {
  return PIVOT.test(text) ? 'pivot' : 'add'
}
