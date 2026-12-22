import { describe, expect, it } from 'bun:test'
import type {
  ToolDefinition,
  ToolResult,
} from '@sumo/browser-mcp/tools/framework'
import {
  unwrapUntrusted,
  wrapUntrusted,
} from '@sumo/browser-mcp/tools/trust-boundary'
import type { ActiveConversationRun } from '../../../../src/api/services/conversation-runs'
import {
  noteScriptCall,
  SCRIPT_STREAK_NOTE,
} from '../../../../src/api/services/mcp/effects/script-streak'

let runs = 0

/** A new run each time: the count is kept per run of a conversation. */
function newRun(): ActiveConversationRun {
  runs += 1
  return {
    conversationId: 'conversation',
    runId: `run-${runs}`,
  } as ActiveConversationRun
}

function note(
  run: ActiveConversationRun | undefined,
  name: string,
  result: ToolResult | undefined,
): ToolResult | undefined {
  return noteScriptCall({ tool: { name } as ToolDefinition, run }, result)
}

function evaluated(value: unknown): ToolResult {
  return {
    content: [{ type: 'text', text: String(value) }],
    structuredContent: { page: 1, value },
  }
}

function ran(value: unknown, logs: string[] = []): ToolResult {
  return {
    content: [{ type: 'text', text: 'ok' }],
    structuredContent: {
      ok: true,
      ...(value !== undefined && {
        value: wrapUntrusted(JSON.stringify(value, null, 2), 'run'),
      }),
      logs,
    },
  }
}

const failed: ToolResult = {
  content: [{ type: 'text', text: 'evaluate: ReferenceError' }],
  isError: true,
}

function noted(result: ToolResult | undefined): boolean {
  return (
    result?.content.some(
      (item) => item.type === 'text' && item.text === SCRIPT_STREAK_NOTE,
    ) ?? false
  )
}

describe('noteScriptCall', () => {
  it('says to stop scripting from the second empty script call in a row', () => {
    const run = newRun()
    expect(noted(note(run, 'evaluate', evaluated([])))).toBe(false)
    const second = note(run, 'run', ran({}))
    expect(noted(second)).toBe(true)
    expect(second?.content[0]).toEqual({ type: 'text', text: 'ok' })
    expect(noted(note(run, 'evaluate', evaluated(null)))).toBe(true)
  })

  it('counts an error, a refusal and a call that threw', () => {
    const run = newRun()
    expect(noted(note(run, 'evaluate', failed))).toBe(false)
    expect(note(run, 'run', undefined)).toBeUndefined()
    expect(noted(note(run, 'run', failed))).toBe(true)
  })

  it('a script call that returns something ends the streak', () => {
    const run = newRun()
    note(run, 'evaluate', evaluated(undefined))
    expect(noted(note(run, 'evaluate', evaluated({ count: 3 })))).toBe(false)
    expect(noted(note(run, 'evaluate', evaluated('')))).toBe(false)
    expect(noted(note(run, 'run', ran(['a'])))).toBe(false)
    expect(noted(note(run, 'run', ran(undefined, ['found 3'])))).toBe(false)
    expect(noted(note(run, 'run', ran(undefined)))).toBe(false)
    expect(noted(note(run, 'run', ran([])))).toBe(true)
  })

  it('a control used through act ends the streak; other tools do not', () => {
    const run = newRun()
    const done: ToolResult = { content: [{ type: 'text', text: 'clicked' }] }
    note(run, 'evaluate', evaluated([]))
    note(run, 'snapshot', done)
    expect(noted(note(run, 'evaluate', evaluated([])))).toBe(true)
    note(run, 'act', done)
    expect(noted(note(run, 'evaluate', evaluated([])))).toBe(false)
  })

  it('keeps one count per run and none outside a run', () => {
    const first = newRun()
    const second = newRun()
    note(first, 'evaluate', evaluated([]))
    expect(noted(note(second, 'evaluate', evaluated([])))).toBe(false)
    expect(noted(note(undefined, 'evaluate', evaluated([])))).toBe(false)
    expect(noted(note(undefined, 'evaluate', evaluated([])))).toBe(false)
  })

  it('a large result saved to a file is not empty', () => {
    const run = newRun()
    const saved: ToolResult = {
      content: [{ type: 'text', text: 'truncated' }],
      structuredContent: { page: 1, writtenToFile: true, path: 'x' },
    }
    note(run, 'evaluate', evaluated([]))
    expect(noted(note(run, 'evaluate', saved))).toBe(false)
    expect(noted(note(run, 'evaluate', evaluated([])))).toBe(false)
  })
})

describe('unwrapUntrusted', () => {
  it('gives back the fenced text, and unfenced text as it is', () => {
    expect(unwrapUntrusted(wrapUntrusted('[]', 'run'))).toBe('[]')
    expect(unwrapUntrusted(wrapUntrusted('a\nb', 'run'))).toBe('a\nb')
    expect(unwrapUntrusted('plain')).toBe('plain')
  })
})
