/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * One trip for a chain of browser calls. A tool is a chain where each call
 * needs a value from the one before (find the element, measure it, press it).
 * On the desktop a call takes a millisecond; a phone's browser answers over
 * SumoLink (Tor), where every call is a trip of 1-2.6 s, so a click made of
 * ten calls took 20 s. The phone end of the link can run such a chain itself
 * (packages/link, internal/phone/cdpproxy.go) and answer once.
 *
 * Only a session whose browser is at the far end of such a link has a batch
 * (`remoteBatch`); everywhere else the chains run call by call, as written.
 */

import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'

/**
 * A value taken from an earlier step's result, from an `each` step's item, or
 * the first of several such values that is there.
 */
export type BatchValue =
  | { $ref: (string | number)[] }
  | { $item: string[] }
  | { $first: BatchValue[] }

export interface BatchStep {
  method: string
  params?: Record<string, unknown>
  /** A list from an earlier step: the call is made once per item, all at once. */
  each?: BatchValue
  /** The step is left out when this value is there (a chain's plan B). */
  unless?: BatchValue
}

/**
 * What one step gave: a call's result or error, one answer per item, or
 * `skipped` for a step its `unless` left out.
 */
export interface StepAnswer {
  result?: unknown
  error?: { message?: string }
  items?: StepAnswer[]
  skipped?: boolean
}

/**
 * Runs the steps in order at the far end and gives one answer per step. A step
 * whose value is missing is not sent and answers with an error; the steps after
 * it still run. Undefined: the far end cannot run a batch (an older phone app):
 * make the calls one by one.
 */
export type RunBatch = (steps: BatchStep[]) => Promise<StepAnswer[] | undefined>

/** `path` into the result of step `step` (its position in the batch). */
export function ref(step: number, ...path: (string | number)[]): BatchValue {
  return { $ref: [step, ...path] }
}

/** The first of `values` that is there. */
export function first(...values: BatchValue[]): BatchValue {
  return { $first: values }
}

/** `path` into the item an `each` step is at. */
export function item(...path: string[]): BatchValue {
  return { $item: path }
}

const REMOTE_BATCH = Symbol('sumo.remoteBatch')

type WithBatch = { [REMOTE_BATCH]?: RunBatch }

/** Gives a session its far end's batch (the phone backend does, per session). */
export function setRemoteBatch(session: ProtocolApi, run: RunBatch): void {
  ;(session as WithBatch)[REMOTE_BATCH] = run
}

/** The session's batch, when its browser is at the far end of a slow link. */
export function remoteBatch(session: ProtocolApi): RunBatch | undefined {
  return (session as WithBatch)[REMOTE_BATCH]
}

/** The result of a step that answered, as a record; undefined otherwise. */
export function stepResult(
  answer: StepAnswer | undefined,
): Record<string, unknown> | undefined {
  const result = answer?.result
  return typeof result === 'object' && result !== null
    ? (result as Record<string, unknown>)
    : undefined
}
