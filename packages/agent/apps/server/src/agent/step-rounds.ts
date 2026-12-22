/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: a task that runs out of steps gets another round instead of stopping
 * mid-task. Each round is the step budget (Advanced settings, 100 by
 * default); up to MAX_ROUNDS rounds; the Stop button ends it at any time.
 *
 * When a round ends, the next step carries a check: is the user's goal met?
 * Met, or stuck with no new approach: the model answers in words and the turn
 * ends there. Not met: it keeps working, with the check in its history. When
 * its last actions repeat, the check says so (a loop it may not see itself).
 */

import type { ModelMessage } from 'ai'

/** What a round needs of a finished step: the tools it called. */
export interface StepCalls {
  toolCalls?: ReadonlyArray<{ toolName: string; input: unknown }>
}

/** How many identical actions in a row count as a loop. */
const REPEATS_FOR_LOOP = 3

export function roundCheckText(
  round: number,
  maxRounds: number,
  roundSteps: number,
  repeated: string | undefined,
): string {
  const loop = repeated
    ? ` Your last ${REPEATS_FOR_LOOP} actions were the same (${repeated}): that is a loop; change approach or tell the user what blocks you.`
    : ''
  return `[Sumo: step limit check] You have used ${roundSteps} steps; this is round ${round} of ${maxRounds}. Is the user's goal met? Look at the page for the evidence. If it is met, say so with the evidence and stop. If you are stuck (the same action again and again, or the page no longer changes), change your approach, or stop and tell the user what blocks you. If it is not met and you are not stuck, continue.${loop}`
}

/** The repeated action ("act {...}") when the last steps all did the same. */
export function repeatedAction(
  steps: ReadonlyArray<StepCalls>,
): string | undefined {
  const calls = steps
    .slice(-REPEATS_FOR_LOOP)
    .map((step) =>
      (step.toolCalls ?? [])
        .map((call) => `${call.toolName} ${JSON.stringify(call.input)}`)
        .join(' + '),
    )
  if (calls.length < REPEATS_FOR_LOOP || !calls[0]) return undefined
  if (calls.some((call) => call !== calls[0])) return undefined
  return calls[0].length > 160 ? `${calls[0].slice(0, 157)}...` : calls[0]
}

/**
 * The step-round state of one agent: `prepare` runs first in every step's
 * prepareStep, on the step's raw messages.
 */
export function createStepRounds(options: {
  roundSteps: number
  maxRounds: number
}) {
  const { roundSteps, maxRounds } = options
  /** Where each check sits in this turn's messages, and its text. */
  let checks: Array<{ at: number; text: string }> = []
  let round = 1

  return {
    /** The steps this turn may take in all its rounds. */
    get totalSteps(): number {
      return roundSteps * maxRounds
    },
    /** The round the current step is in (1 for a turn that never hit the cap). */
    get round(): number {
      return round
    },
    get maxRounds(): number {
      return maxRounds
    },
    prepare(
      messages: ModelMessage[],
      steps: ReadonlyArray<StepCalls>,
    ): ModelMessage[] {
      if (steps.length === 0) {
        checks = []
        round = 1
        return messages
      }
      if (steps.length % roundSteps === 0) {
        const next = steps.length / roundSteps + 1
        if (next > round && next <= maxRounds) {
          round = next
          checks.push({
            at: messages.length,
            text: roundCheckText(
              round,
              maxRounds,
              roundSteps,
              repeatedAction(steps),
            ),
          })
        }
      }
      if (checks.length === 0) return messages
      // Each check stays where it was first asked, so the history before it
      // never changes (the model server's prompt cache holds).
      const result: ModelMessage[] = []
      let next = 0
      messages.forEach((message, index) => {
        while (next < checks.length && checks[next]?.at === index) {
          result.push({ role: 'user', content: checks[next]?.text ?? '' })
          next++
        }
        result.push(message)
      })
      while (next < checks.length) {
        result.push({ role: 'user', content: checks[next]?.text ?? '' })
        next++
      }
      return result
    },
  }
}

export type StepRounds = ReturnType<typeof createStepRounds>
