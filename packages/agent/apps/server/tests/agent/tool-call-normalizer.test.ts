/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import { normalizeAssistantText } from '../../src/agent/tool-call-normalizer'

const TOOLS = ['navigate_page', 'get_page_content', 'click']

describe('normalizeAssistantText', () => {
  it('strips <think> blocks and reports it', () => {
    const r = normalizeAssistantText('<think>plan</think>Done.', TOOLS)
    expect(r.content).toBe('Done.')
    expect(r.toolCalls).toEqual([])
    expect(r.changes).toEqual(['stripped <think> block(s)'])
  })

  it('keeps <think> blocks when stripping is off', () => {
    const r = normalizeAssistantText('<think>plan</think>Done.', TOOLS, false)
    expect(r.content).toBe('<think>plan</think>Done.')
    expect(r.changes).toEqual([])
  })

  it('extracts a <tool_call> block and removes the markup', () => {
    const r = normalizeAssistantText(
      'Opening it.\n<tool_call>{"name":"navigate_page","arguments":{"url":"https://example.com"}}</tool_call>',
      TOOLS,
    )
    expect(r.content).toBe('Opening it.')
    expect(r.toolCalls).toHaveLength(1)
    expect(r.toolCalls[0]).toMatchObject({
      name: 'navigate_page',
      arguments: { url: 'https://example.com' },
    })
  })

  it('an unclosed <tool_call> with long blank runs returns at once', () => {
    // The old pattern took cubic time here: 8K blank lines froze the server
    // about 90 s, and the browser killed it mid-run.
    for (const blank of ['\n', ' ']) {
      const text = `<tool_call>${blank.repeat(50_000)}x`
      const started = performance.now()
      normalizeAssistantText(text, ['navigate'])
      expect(performance.now() - started).toBeLessThan(500)
    }
    const spaced = `<tool_call>\n\n  {"name":"navigate","arguments":{"url":"https://a.test"}}  \n\n</tool_call>`
    expect(
      normalizeAssistantText(spaced, ['navigate']).toolCalls[0]?.name,
    ).toBe('navigate')
  })

  it('extracts several <tool_call> blocks with unique ids', () => {
    const r = normalizeAssistantText(
      '<tool_call>{"name":"click","arguments":{"id":1}}</tool_call><tool_call>{"name":"click","arguments":{"id":2}}</tool_call>',
      TOOLS,
    )
    expect(r.toolCalls.map((t) => t.arguments.id)).toEqual([1, 2])
    expect(new Set(r.toolCalls.map((t) => t.id)).size).toBe(2)
  })

  it('extracts the <|tool_call|> variant', () => {
    const r = normalizeAssistantText(
      '<|tool_call|>{"name":"click","arguments":{"id":7}}<|/tool_call|>',
      TOOLS,
    )
    expect(r.toolCalls[0]).toMatchObject({
      name: 'click',
      arguments: { id: 7 },
    })
  })

  it('accepts "function" for the name and "parameters" for the arguments', () => {
    const r = normalizeAssistantText(
      '<tool_call>{"function":"click","parameters":{"id":3}}</tool_call>',
      TOOLS,
    )
    expect(r.toolCalls[0]).toMatchObject({
      name: 'click',
      arguments: { id: 3 },
    })
  })

  it('parses arguments sent as a JSON string', () => {
    const r = normalizeAssistantText(
      '<tool_call>{"name":"click","arguments":"{\\"id\\": 4}"}</tool_call>',
      TOOLS,
    )
    expect(r.toolCalls[0]?.arguments).toEqual({ id: 4 })
  })

  it('repairs python literals and trailing commas', () => {
    const r = normalizeAssistantText(
      '<tool_call>{"name":"get_page_content","arguments":{"full":True,"tab":None,},}</tool_call>',
      TOOLS,
    )
    expect(r.toolCalls[0]?.arguments).toEqual({ full: true, tab: null })
  })

  it('leaves a <tool_call> block with unparseable JSON in place', () => {
    const text = '<tool_call>{not json at all</tool_call>'
    const r = normalizeAssistantText(text, TOOLS)
    expect(r.toolCalls).toEqual([])
    expect(r.content).toBe(text)
  })

  it('extracts a bare-JSON call to a known tool', () => {
    const r = normalizeAssistantText(
      '{"name":"navigate_page","arguments":{"url":"https://a.test"}}',
      TOOLS,
    )
    expect(r.content).toBe('')
    expect(r.toolCalls[0]).toMatchObject({ name: 'navigate_page' })
    expect(r.changes).toEqual(['extracted 1 bare-JSON tool call(s)'])
  })

  it('extracts one bare-JSON call per line and keeps other lines', () => {
    const r = normalizeAssistantText(
      '{"name":"click","arguments":{"id":1}}\n{"name":"click","arguments":{"id":2}}\n{"note":"keep me"}',
      TOOLS,
    )
    expect(r.toolCalls).toHaveLength(2)
    expect(r.content).toBe('{"note":"keep me"}')
  })

  it('ignores bare JSON naming a tool the model does not have', () => {
    const text = '{"name":"delete_everything","arguments":{}}'
    const r = normalizeAssistantText(text, TOOLS)
    expect(r.toolCalls).toEqual([])
    expect(r.content).toBe(text)
  })

  it('extracts an XML-style call with JSON-coerced child arguments', () => {
    const r = normalizeAssistantText(
      'Clicking.<click><id>12</id><label>Buy</label></click>',
      TOOLS,
    )
    expect(r.content).toBe('Clicking.')
    expect(r.toolCalls[0]).toMatchObject({
      name: 'click',
      arguments: { id: 12, label: 'Buy' },
    })
  })

  it('never treats HTML tags as tools, even if a tool has that name', () => {
    const text = '<p>hello</p> and <code>x</code>'
    const r = normalizeAssistantText(text, ['p', 'code'])
    expect(r.toolCalls).toEqual([])
    expect(r.content).toBe(text)
  })

  it('extracts a python-style call with typed keyword arguments', () => {
    const r = normalizeAssistantText(
      "I'll read it.\nget_page_content(tab_id=3, format='markdown', full=True, note=\"a, b\")",
      TOOLS,
    )
    expect(r.content).toBe("I'll read it.")
    expect(r.toolCalls[0]).toMatchObject({
      name: 'get_page_content',
      arguments: { tab_id: 3, format: 'markdown', full: true, note: 'a, b' },
    })
  })

  it('ignores python-style calls to unknown functions', () => {
    const text = 'Use print(x) to debug.'
    const r = normalizeAssistantText(text, TOOLS)
    expect(r.toolCalls).toEqual([])
    expect(r.content).toBe(text)
  })

  it('returns plain prose untouched, and skips list-based formats with no tools', () => {
    const prose = normalizeAssistantText('The page title is Example.', TOOLS)
    expect(prose).toEqual({
      content: 'The page title is Example.',
      toolCalls: [],
      changes: [],
    })
    const noTools = normalizeAssistantText(
      '{"name":"click","arguments":{}}',
      [],
    )
    expect(noTools.toolCalls).toEqual([])
  })

  it('reads a Qwen <function=> call with its closing tags missing and fixes a prefixed name', () => {
    const r = normalizeAssistantText(
      '<tool_call> <function=filesystem_navigate> <parameter=action> reload <parameter=page> 6 </tool_call>',
      ['navigate', 'filesystem_read'],
    )
    expect(r.content).toBe('')
    expect(r.toolCalls).toHaveLength(1)
    expect(r.toolCalls[0]).toMatchObject({
      name: 'navigate',
      arguments: { action: 'reload', page: 6 },
    })
  })

  it('reads a complete Qwen <function=> call', () => {
    const r = normalizeAssistantText(
      'Opening it.\n<tool_call>\n<function=navigate_page>\n<parameter=url>\nhttps://a.test\n</parameter>\n</function>\n</tool_call>',
      TOOLS,
    )
    expect(r.content).toBe('Opening it.')
    expect(r.toolCalls[0]).toMatchObject({
      name: 'navigate_page',
      arguments: { url: 'https://a.test' },
    })
  })
})
