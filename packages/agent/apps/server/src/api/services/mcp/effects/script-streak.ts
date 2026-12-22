/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: stops a script hunt. A model that cannot find a control tends to
 * guess at the page with `evaluate` / `run`, call after call (24 of 36 calls
 * in one run), while the control sits on screen behind a menu or a category.
 * From the second script call in a row that found nothing (an empty value, an
 * error, a time-out, a refusal), the result says to stop scripting and use
 * what is on screen. A script call that returns something, or a control used
 * through `act`, ends the streak.
 */

import type { ToolResult } from '@sumo/browser-mcp/tools/framework'
import { unwrapUntrusted } from '@sumo/browser-mcp/tools/trust-boundary'
import type { BrowserToolCall } from '../browser-tool-dispatch'

const SCRIPT_TOOLS = new Set(['evaluate', 'run'])
const STREAK_AT = 2
const MAX_RUNS = 200
const EMPTY_TEXT = new Set(['', 'undefined', 'null', '[]', '{}', '""'])

export const SCRIPT_STREAK_NOTE =
  'Scripts are not finding it on this page: this is another script call in a row that came back empty or failed. Stop scripting. Take a screenshot, read what is on screen and use the controls with act. A control that is not shown sits behind a menu, a category or a section: open that first.'

/** Script calls in a row that found nothing, per run of a conversation. */
const streaks = new Map<string, number>()

/**
 * Counts one finished tool call. Returns the result to hand to the model:
 * the same one, or a copy with the note once the streak is long enough.
 * `result` is undefined when the call threw (stopped, timed out).
 */
export function noteScriptCall(
  call: Pick<BrowserToolCall, 'tool' | 'run'>,
  result: ToolResult | undefined,
): ToolResult | undefined {
  if (!call.run) return result
  const key = `${call.run.conversationId}:${call.run.runId}`
  const name = call.tool.name
  if (name === 'act' && result && !result.isError) {
    streaks.delete(key)
    return result
  }
  if (!SCRIPT_TOOLS.has(name)) return result
  if (result && !foundNothing(name, result)) {
    streaks.delete(key)
    return result
  }
  const count = (streaks.get(key) ?? 0) + 1
  streaks.delete(key)
  streaks.set(key, count)
  if (streaks.size > MAX_RUNS) {
    const oldest = streaks.keys().next().value
    if (oldest !== undefined) streaks.delete(oldest)
  }
  if (!result || count < STREAK_AT) return result
  return {
    ...result,
    content: [...result.content, { type: 'text', text: SCRIPT_STREAK_NOTE }],
  }
}

function foundNothing(name: string, result: ToolResult): boolean {
  if (result.isError) return true
  const data = asRecord(result.structuredContent)
  if (!data) return false
  if (name === 'evaluate') {
    if ('writtenToFile' in data) return false
    return isEmptyValue(data.value)
  }
  // run: its value arrives fenced as page text; what it logged counts too.
  if (data.ok === false) return true
  if (Array.isArray(data.logs) && data.logs.length > 0) return false
  if (data.value === undefined) return true
  return typeof data.value === 'string'
    ? EMPTY_TEXT.has(unwrapUntrusted(data.value).trim())
    : isEmptyValue(data.value)
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return EMPTY_TEXT.has(value.trim())
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value).length === 0
  return false
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
