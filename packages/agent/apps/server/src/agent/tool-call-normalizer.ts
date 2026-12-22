/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: tool-call normalizer for local (llama.cpp) models, applied through
 * `tool-call-normalization-middleware.ts`.
 *
 * TypeScript port of the the broker's
 * `orca_graph/tool_call_adapter.py::normalize_message`, keeping the formats
 * local instruct models actually emit: `<think>` stripping, `<tool_call>` /
 * `<|tool_call|>` blocks, bare JSON, XML elements and python-style calls. The
 * Sumo-only ReAct shim and untrusted-output echo filter are left out.
 */

export interface NormalizedToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

export interface NormalizeResult {
  content: string
  toolCalls: NormalizedToolCall[]
  changes: string[]
}

// ── Regex patterns ──────────────────────────────────────────────────────────

// No \s* around the lazy body: with an unclosed tag and a long run of blank
// space the engine tries every split of that run (cubic time). 8K blank lines
// froze the server about 90 s and the browser killed it mid-run. Trim in code.
const TOOL_CALL_BLOCK = /<tool_call>([\s\S]*?)<\/tool_call>/gi
const ALT_TOOL_CALL_BLOCK = /<\|tool_call\|>([\s\S]*?)<\|\/tool_call\|>/g
const THINK_BLOCK = /<think>[\s\S]*?<\/think>/gi
const XML_TAG = /<([a-zA-Z_][a-zA-Z0-9_]*?)>([\s\S]*?)<\/\1>/g

// HTML / markdown tags we must never treat as tool names.
const HTML_TAGS = new Set(
  (
    'a abbr b blockquote br caption cite code col colgroup data dd del dfn ' +
    'div dl dt em figure figcaption footer h1 h2 h3 h4 h5 h6 head header ' +
    'hr html i img input label li link main mark menu meta nav ol option p ' +
    'pre s script section select small span strong sub sup table tbody td ' +
    'template textarea tfoot th thead time title tr u ul var video'
  ).split(' '),
)

let callCounter = 0
function genCallId(): string {
  // Deterministic-enough unique id; the AI SDK only requires per-turn uniqueness.
  callCounter = (callCounter + 1) % Number.MAX_SAFE_INTEGER
  return `call_local_${Date.now().toString(36)}_${callCounter}`
}

// ── JSON helpers ──────────────────────────────────────────────────────────────

function repairJson(s: string): unknown {
  const trimmed = s.trim()
  if (!trimmed) throw new Error('empty string')
  try {
    return JSON.parse(trimmed)
  } catch {
    // fall through to repair
  }
  const repaired = trimmed
    .replace(/\bTrue\b/g, 'true')
    .replace(/\bFalse\b/g, 'false')
    .replace(/\bNone\b/g, 'null')
    .replace(/,\s*([}\]])/g, '$1') // trailing commas
    .replace(/\/\/[^\n]*/g, '') // line comments
  try {
    return JSON.parse(repaired)
  } catch {
    // fall through to substring scan
  }
  const m = repaired.match(/(\{[\s\S]*\}|\[[\s\S]*\])/)
  if (m) {
    try {
      return JSON.parse(m[1])
    } catch {
      // give up
    }
  }
  throw new Error(`cannot parse JSON: ${trimmed.slice(0, 200)}`)
}

function fixArguments(args: unknown): Record<string, unknown> {
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    return args as Record<string, unknown>
  }
  if (typeof args === 'string') {
    const stripped = args.trim()
    if (!stripped) return {}
    try {
      const parsed = repairJson(stripped)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
      return { value: parsed }
    } catch {
      return { _raw: stripped }
    }
  }
  return {}
}

// ── Extraction from text ───────────────────────────────────────────────────────

function parseToolCallJson(text: string): NormalizedToolCall | null {
  const t = text.trim()
  if (!t) return null
  let data: unknown
  try {
    data = repairJson(t)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const obj = data as Record<string, unknown>
  const name = obj.name ?? obj.function
  if (!name || typeof name !== 'string') return null
  const args = obj.arguments ?? obj.parameters ?? {}
  return { id: genCallId(), name, arguments: fixArguments(args) }
}

function extractToolCallBlocks(content: string): {
  content: string
  extracted: NormalizedToolCall[]
} {
  const extracted: NormalizedToolCall[] = []
  let out = content
  for (const pattern of [TOOL_CALL_BLOCK, ALT_TOOL_CALL_BLOCK]) {
    out = out.replace(pattern, (_full, inner: string) => {
      const tc = parseToolCallJson(inner.trim())
      if (tc) extracted.push(tc)
      return ''
    })
  }
  return { content: out.trim(), extracted }
}

function extractBareJsonToolCalls(
  content: string,
  tools: Set<string>,
): { content: string; extracted: NormalizedToolCall[] } {
  if (tools.size === 0) return { content, extracted: [] }
  const stripped = content.trim()
  if (!stripped.startsWith('{')) return { content, extracted: [] }

  const extracted: NormalizedToolCall[] = []
  const remaining: string[] = []
  for (const rawLine of stripped.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    let data: unknown
    try {
      data = repairJson(line)
    } catch {
      remaining.push(line)
      continue
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      remaining.push(line)
      continue
    }
    const obj = data as Record<string, unknown>
    const name = (obj.name ?? obj.function) as string | undefined
    if (!name || !tools.has(name)) {
      remaining.push(line)
      continue
    }
    const args = obj.arguments ?? obj.parameters ?? {}
    extracted.push({ id: genCallId(), name, arguments: fixArguments(args) })
  }
  if (extracted.length === 0) return { content, extracted: [] }
  return { content: remaining.join('\n').trim(), extracted }
}

/** Parse `<key>value</key>` children of an XML tool element into an args object. */
function parseXmlArgs(inner: string): Record<string, unknown> {
  const args: Record<string, unknown> = {}
  const childRe = /<([^/>\s]+?)>([\s\S]*?)<\/\1>/g
  let child: RegExpExecArray | null
  // biome-ignore lint/suspicious/noAssignInExpressions: regex exec loop idiom
  while ((child = childRe.exec(inner)) !== null) {
    const key = child[1]
    let val: unknown = child[2].trim()
    try {
      val = JSON.parse(val as string)
    } catch {
      // keep string
    }
    args[key] = val
  }
  return args
}

function extractXmlToolCalls(
  content: string,
  tools: Set<string>,
): { content: string; extracted: NormalizedToolCall[] } {
  if (tools.size === 0) return { content, extracted: [] }
  const extracted: NormalizedToolCall[] = []
  const cleaned = content.replace(
    XML_TAG,
    (full, tag: string, inner: string) => {
      if (HTML_TAGS.has(tag.toLowerCase()) || !tools.has(tag)) return full
      extracted.push({
        id: genCallId(),
        name: tag,
        arguments: parseXmlArgs(inner),
      })
      return ''
    },
  )
  return { content: cleaned.trim(), extracted }
}

/**
 * Python-style call written as plain text (some instruct models do this):
 *   I'll check the page.
 *   getPageContent(tabId=3, format='markdown')
 * Extract the FIRST identifier-followed-by-paren whose name is a known tool,
 * parsing the paren-balanced (string-aware) argument list into kwargs.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: a string-aware paren-matching scanner is inherently branchy; ported verbatim from the proven Python implementation.
function extractPythonCall(
  content: string,
  tools: Set<string>,
): { content: string; extracted: NormalizedToolCall[] } {
  if (tools.size === 0 || !content) return { content, extracted: [] }
  const idRe = /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g
  let m: RegExpExecArray | null
  // biome-ignore lint/suspicious/noAssignInExpressions: regex exec loop idiom
  while ((m = idRe.exec(content)) !== null) {
    const name = m[1]
    if (!tools.has(name)) continue
    const start = m.index + m[0].length - 1 // index of "("
    let depth = 0
    let end = -1
    let inStr: string | null = null
    let escaped = false
    for (let i = start; i < content.length; i++) {
      const ch = content[i]
      if (escaped) {
        escaped = false
        continue
      }
      if (ch === '\\' && inStr) {
        escaped = true
        continue
      }
      if (inStr) {
        if (ch === inStr) inStr = null
        continue
      }
      if (ch === '"' || ch === "'") {
        inStr = ch
        continue
      }
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    if (end <= start) continue
    const argsSrc = content.slice(start + 1, end)
    const kwargs = parseKwargs(argsSrc)
    const extracted: NormalizedToolCall[] = [
      { id: genCallId(), name, arguments: kwargs },
    ]
    const cleaned = (content.slice(0, m.index) + content.slice(end + 1)).trim()
    return { content: cleaned, extracted }
  }
  return { content, extracted: [] }
}

/**
 * Parse a python-ish kwarg list `a=1, b='x', c=true` into an object.
 * String-aware split on top-level commas, then `key=value` with JSON-ish value
 * coercion. Best-effort — falls back to the raw token if a value won't parse.
 */
function parseKwargs(src: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const parts: string[] = []
  let depth = 0
  let inStr: string | null = null
  let escaped = false
  let buf = ''
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (escaped) {
      buf += ch
      escaped = false
      continue
    }
    if (ch === '\\' && inStr) {
      buf += ch
      escaped = true
      continue
    }
    if (inStr) {
      buf += ch
      if (ch === inStr) inStr = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inStr = ch
      buf += ch
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') depth--
    if (ch === ',' && depth === 0) {
      parts.push(buf)
      buf = ''
      continue
    }
    buf += ch
  }
  if (buf.trim()) parts.push(buf)

  for (const part of parts) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    const key = part.slice(0, eq).trim()
    if (!key) continue
    const rawVal = part.slice(eq + 1).trim()
    out[key] = coerceValue(rawVal)
  }
  return out
}

function coerceValue(raw: string): unknown {
  if (!raw) return ''
  // python-style single-quoted → double-quoted for JSON
  let candidate = raw
  if (
    (candidate.startsWith("'") && candidate.endsWith("'")) ||
    (candidate.startsWith('"') && candidate.endsWith('"'))
  ) {
    candidate = `"${candidate.slice(1, -1).replace(/"/g, '\\"')}"`
  } else if (candidate === 'True') candidate = 'true'
  else if (candidate === 'False') candidate = 'false'
  else if (candidate === 'None') candidate = 'null'
  try {
    return JSON.parse(candidate)
  } catch {
    return raw
  }
}

/**
 * Qwen3-Coder's XML form (a run ended on one):
 *   <tool_call><function=navigate><parameter=action>reload</parameter>...
 * Small local models drop the closing tags, so a parameter's value runs to
 * the next tag of the form or the end of the text.
 */
const FUNCTION_CALL =
  /<function=([\w.-]+)>([\s\S]*?)(?=<function=|<\/tool_call>|$)/g
const FUNCTION_PARAMETER =
  /<parameter=([\w.-]+)>([\s\S]*?)(?=<parameter=|<\/parameter>|<\/function>|<\/tool_call>|$)/g

function extractFunctionCalls(content: string): {
  content: string
  extracted: NormalizedToolCall[]
} {
  const extracted: NormalizedToolCall[] = []
  const out = content.replace(FUNCTION_CALL, (_full, name: string, body) => {
    const args: Record<string, unknown> = {}
    for (const [, key, value] of (body as string).matchAll(
      FUNCTION_PARAMETER,
    )) {
      args[key] = coerceValue(value.trim())
    }
    extracted.push({ id: genCallId(), name, arguments: args })
    return ''
  })
  return {
    content: out
      .replace(/<\/?tool_call>|<\/function>|<\/parameter>/g, '')
      .trim(),
    extracted,
  }
}

/**
 * A known tool for a name the model got wrong by a prefix
 * (filesystem_navigate for navigate); the name itself when there is none, so
 * the model hears the tool does not exist instead of the run ending.
 */
function resolveToolName(name: string, tools: Set<string>): string {
  if (tools.size === 0 || tools.has(name)) return name
  const matches = [...tools].filter(
    (known) => name.endsWith(`_${known}`) || name.endsWith(`.${known}`),
  )
  return matches.sort((a, b) => b.length - a.length)[0] ?? name
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Normalize raw assistant text into clean prose + a list of tool calls.
 *
 * @param rawText  the full text the model produced this turn
 * @param toolNames the names of tools the model has access to (for validating
 *   bare-JSON / XML / python-style extraction so we don't treat `<p>` as a tool)
 * @param stripThinking remove `<think>...</think>` blocks
 */
export function normalizeAssistantText(
  rawText: string,
  toolNames: string[],
  stripThinking = true,
): NormalizeResult {
  const tools = new Set(toolNames)
  const changes: string[] = []
  let content = rawText ?? ''
  const toolCalls: NormalizedToolCall[] = []

  // 1. Strip <think> blocks
  if (stripThinking && content) {
    const after = content.replace(THINK_BLOCK, '').trim()
    if (after !== content.trim()) {
      changes.push('stripped <think> block(s)')
      content = after
    }
  }

  // 2. <tool_call> / <|tool_call|> blocks (no tool list needed — explicit)
  if (
    content &&
    (content.toLowerCase().includes('<tool_call>') ||
      content.includes('<|tool_call|>'))
  ) {
    const { content: cleaned, extracted } = extractToolCallBlocks(content)
    if (extracted.length > 0) {
      changes.push(`extracted ${extracted.length} <tool_call> block(s)`)
      toolCalls.push(...extracted)
      content = cleaned
    }
  }

  // 2b. Qwen3-Coder <function=...> calls, closing tags optional
  if (toolCalls.length === 0 && content.includes('<function=')) {
    const { content: cleaned, extracted } = extractFunctionCalls(content)
    if (extracted.length > 0) {
      changes.push(`extracted ${extracted.length} <function=> call(s)`)
      toolCalls.push(...extracted)
      content = cleaned
    }
  }

  // 3. Bare-JSON tool calls
  if (toolCalls.length === 0 && content && tools.size > 0) {
    const { content: cleaned, extracted } = extractBareJsonToolCalls(
      content,
      tools,
    )
    if (extracted.length > 0) {
      changes.push(`extracted ${extracted.length} bare-JSON tool call(s)`)
      toolCalls.push(...extracted)
      content = cleaned
    }
  }

  // 4. XML-style invocations
  if (toolCalls.length === 0 && content && tools.size > 0) {
    const { content: cleaned, extracted } = extractXmlToolCalls(content, tools)
    if (extracted.length > 0) {
      changes.push(`extracted ${extracted.length} XML tool call(s)`)
      toolCalls.push(...extracted)
      content = cleaned
    }
  }

  // 5. Python-style call
  if (toolCalls.length === 0 && content && tools.size > 0) {
    const { content: cleaned, extracted } = extractPythonCall(content, tools)
    if (extracted.length > 0) {
      changes.push(`extracted ${extracted.length} python-style tool call(s)`)
      toolCalls.push(...extracted)
      content = cleaned
    }
  }

  for (const call of toolCalls) {
    const name = resolveToolName(call.name, tools)
    if (name !== call.name) {
      changes.push(`renamed ${call.name} to ${name}`)
      call.name = name
    }
  }

  return { content, toolCalls, changes }
}
