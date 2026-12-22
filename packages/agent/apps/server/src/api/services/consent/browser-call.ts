/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the consent verdict for one browser-tool call. Reads what the policy
 * needs from the browser (the page's address, the field typed into, the name
 * of the control clicked) and hands the rest to policy.ts. A fact it cannot
 * read counts the restrictive way (an unreadable field is a sensitive one).
 */

import type { BrowserSession } from '@sumo/browser-core/core/session'
import {
  type ConsentVerdict,
  decideMachine,
  decideOpen,
  decidePageAction,
  type PageAction,
  type TaskScope,
} from './policy'
import { siteOf } from './site'
import { socialRefusal } from './social'

export interface BrowserCallInput {
  toolName: string
  args: Record<string, unknown>
  readOnly: boolean
  session: BrowserSession
}

const FREE_ACT_KINDS = new Set(['hover', 'focus', 'scroll'])
const MAX_SCRIPT_SHOWN = 600

/** The verdict for one browser-tool call under a task's scope. */
export async function decideBrowserCall(
  scope: TaskScope,
  input: BrowserCallInput,
): Promise<ConsentVerdict> {
  const { toolName, args, session } = input
  if (scope.mode === 'social') {
    const refusal = socialRefusal(toolName, args)
    if (refusal) return { verdict: 'refuse', reason: refusal }
  }
  const page = typeof args.page === 'number' ? args.page : undefined
  switch (toolName) {
    case 'navigate': {
      const action = typeof args.action === 'string' ? args.action : 'url'
      if (action !== 'url') return { verdict: 'allow' }
      return decideOpen(scope, typeof args.url === 'string' ? args.url : '')
    }
    case 'tabs': {
      if (args.action !== 'new') return { verdict: 'allow' }
      return decideOpen(
        scope,
        typeof args.url === 'string' ? args.url : 'about:blank',
      )
    }
    case 'sumo_tor_open':
      return typeof args.url === 'string'
        ? decideOpen(scope, args.url)
        : { verdict: 'allow' }
    case 'act':
      return decideAct(scope, session, page, args)
    case 'evaluate':
    case 'upload':
    case 'download':
    case 'sumo_shields_set':
      return decideMachineTool(scope, session, page, toolName, args)
    case 'run':
      // run is read-only and sandboxed; the pages it opens are checked by
      // ToolContext.openUrlCheck (run-sandbox.ts).
      return { verdict: 'allow' }
    default:
      return input.readOnly
        ? { verdict: 'allow' }
        : decideMachine(
            scope,
            'tool',
            `Use the browser tool "${toolName}"`,
            JSON.stringify(args),
          )
  }
}

async function decideMachineTool(
  scope: TaskScope,
  session: BrowserSession,
  page: number | undefined,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ConsentVerdict> {
  switch (toolName) {
    case 'evaluate': {
      const url = await pageUrl(session, page)
      const code = typeof args.code === 'string' ? args.code : ''
      return decideMachine(
        scope,
        'script',
        `Run a script inside ${siteOf(url) ?? url ?? 'a page'}`,
        code.length > MAX_SCRIPT_SHOWN
          ? `${code.slice(0, MAX_SCRIPT_SHOWN)}…`
          : code,
        code,
      )
    }
    case 'upload': {
      const url = await pageUrl(session, page)
      const files = [
        ...(typeof args.file === 'string' ? [args.file] : []),
        ...(Array.isArray(args.files)
          ? args.files.filter((f): f is string => typeof f === 'string')
          : []),
      ]
      return decideMachine(
        scope,
        'upload',
        `Send a file from your computer to ${siteOf(url) ?? url ?? 'a page'}`,
        files.join('\n'),
        files,
      )
    }
    case 'download': {
      const url = await pageUrl(session, page)
      const name =
        typeof args.ref === 'string'
          ? refName(session, page, args.ref)
          : undefined
      return decideMachine(
        scope,
        'download',
        `Download a file from ${siteOf(url) ?? url ?? 'a page'}`,
        name ? `The link "${name}" on ${url}` : (url ?? ''),
      )
    }
    case 'sumo_shields_set':
      return decideMachine(
        scope,
        'tool',
        'Change Shields (ad and tracker blocking)',
        JSON.stringify(args),
      )
    default:
      return decideMachine(
        scope,
        'tool',
        `Use the browser tool "${toolName}"`,
        JSON.stringify(args),
      )
  }
}

async function decideAct(
  scope: TaskScope,
  session: BrowserSession,
  page: number | undefined,
  args: Record<string, unknown>,
): Promise<ConsentVerdict> {
  const kind = typeof args.kind === 'string' ? args.kind : ''
  if (FREE_ACT_KINDS.has(kind)) return { verdict: 'allow' }
  const url = await pageUrl(session, page)
  const action = await pageAction(session, page, kind, args)
  return decidePageAction(scope, url, action)
}

async function pageAction(
  session: BrowserSession,
  page: number | undefined,
  kind: string,
  args: Record<string, unknown>,
): Promise<PageAction> {
  switch (kind) {
    case 'click':
      return {
        type: 'click',
        name:
          typeof args.ref === 'string'
            ? refName(session, page, args.ref)
            : undefined,
      }
    case 'fill': {
      const refs = [
        ...(typeof args.ref === 'string' ? [args.ref] : []),
        ...(Array.isArray(args.fields)
          ? args.fields
              .map((f) => (f as { ref?: unknown }).ref)
              .filter((r): r is string => typeof r === 'string')
          : []),
      ]
      for (const ref of refs) {
        const field = await refField(session, page, ref)
        if (field.sensitive) {
          return {
            type: 'sensitive',
            field: field.label,
            value: fillValue(args, ref),
          }
        }
      }
      return { type: 'input', what: 'fill in a form field' }
    }
    case 'type': {
      const field = await focusedField(session, page)
      if (field.sensitive) {
        return { type: 'sensitive', field: field.label, value: textOf(args) }
      }
      return { type: 'input', what: 'type text' }
    }
    case 'type_at': {
      const field = await fieldAt(session, page, args.x, args.y)
      if (field.sensitive) {
        return { type: 'sensitive', field: field.label, value: textOf(args) }
      }
      return { type: 'input', what: 'type text' }
    }
    case 'press':
      return {
        type: 'input',
        what: `press ${typeof args.key === 'string' ? args.key : 'a key'}`,
      }
    case 'select':
      return { type: 'input', what: 'choose an option' }
    case 'check':
    case 'uncheck':
      return { type: 'input', what: `${kind} a box` }
    case 'click_at':
      return { type: 'input', what: 'click at a point on the page' }
    default:
      return { type: 'input', what: kind || 'act on the page' }
  }
}

function textOf(args: Record<string, unknown>): string | undefined {
  return typeof args.text === 'string' ? args.text : undefined
}

/** The value a fill would type into one field (`value`, or that field's in `fields`). */
function fillValue(
  args: Record<string, unknown>,
  ref: string,
): string | undefined {
  if (args.ref === ref && typeof args.value === 'string') return args.value
  if (!Array.isArray(args.fields)) return undefined
  const entry = args.fields.find((f) => (f as { ref?: unknown }).ref === ref) as
    | { value?: unknown }
    | undefined
  return typeof entry?.value === 'string' ? entry.value : undefined
}

async function pageUrl(
  session: BrowserSession,
  page: number | undefined,
): Promise<string | undefined> {
  if (page === undefined) return undefined
  try {
    return (await session.pages.refresh(page))?.url
  } catch {
    return session.pages.getInfo(page)?.url
  }
}

function refName(
  session: BrowserSession,
  page: number | undefined,
  ref: string,
): string | undefined {
  if (page === undefined) return undefined
  try {
    return session.observe(page).lastRefs.get(ref)?.name
  } catch {
    return undefined
  }
}

export interface FieldFacts {
  sensitive: boolean
  /** How the card names it: "a password field", the field "Card number". */
  label: string
}

const SENSITIVE_AUTOCOMPLETE =
  /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/i
const SENSITIVE_NAME =
  /(passw|passcode|\bpin\b|card ?num|cardnumber|cc-?num|\bcvc\b|\bcvv\b|\bcsc\b|security ?code|expir|\biban\b|routing|account ?num|\bssn\b|social security|seed ?phrase|recovery ?phrase|secret ?phrase|private ?key|mnemonic)/i

/** Sensitive by type, autocomplete or name; the attributes come as a map. */
export function fieldFacts(
  tag: string,
  attrs: Readonly<Record<string, string>>,
): FieldFacts {
  const type = (attrs.type ?? '').toLowerCase()
  const shown =
    attrs['aria-label'] || attrs.placeholder || attrs.name || attrs.id || ''
  const named = [
    attrs.name,
    attrs.id,
    attrs['aria-label'],
    attrs.placeholder,
    attrs.autocomplete,
  ]
    .filter(Boolean)
    .join(' ')
  const sensitive =
    type === 'password' ||
    SENSITIVE_AUTOCOMPLETE.test(attrs.autocomplete ?? '') ||
    SENSITIVE_NAME.test(named)
  const label =
    type === 'password'
      ? 'a password field'
      : shown
        ? `the field "${shown}"`
        : `a ${tag.toLowerCase()} field`
  return { sensitive, label }
}

const UNREADABLE: FieldFacts = {
  sensitive: true,
  label: 'a field Sumo could not identify',
}

function attributeMap(
  flat: readonly string[] | undefined,
): Record<string, string> {
  const map: Record<string, string> = {}
  for (let i = 0; flat && i + 1 < flat.length; i += 2) {
    const key = flat[i]
    const value = flat[i + 1]
    if (key !== undefined && value !== undefined) map[key.toLowerCase()] = value
  }
  return map
}

async function refField(
  session: BrowserSession,
  page: number | undefined,
  ref: string,
): Promise<FieldFacts> {
  if (page === undefined) return UNREADABLE
  try {
    const element = await session.observe(page).resolveRef(ref)
    const described = await element.session.DOM.describeNode({
      backendNodeId: element.backendNodeId,
    })
    return fieldFacts(
      described.node.nodeName,
      attributeMap(described.node.attributes),
    )
  } catch {
    return UNREADABLE
  }
}

async function fieldAt(
  session: BrowserSession,
  page: number | undefined,
  x: unknown,
  y: unknown,
): Promise<FieldFacts> {
  if (page === undefined || typeof x !== 'number' || typeof y !== 'number') {
    return UNREADABLE
  }
  try {
    const { session: cdp } = await session.pages.getSession(page)
    const located = await cdp.DOM.getNodeForLocation({
      x: Math.round(x),
      y: Math.round(y),
    })
    const described = await cdp.DOM.describeNode({
      backendNodeId: located.backendNodeId,
    })
    return fieldFacts(
      described.node.nodeName,
      attributeMap(described.node.attributes),
    )
  } catch {
    return UNREADABLE
  }
}

/** The focused element, through open shadow roots and same-origin frames. */
const FOCUSED_FIELD_SCRIPT = `(() => {
  let el = document.activeElement
  for (let i = 0; el && i < 20; i++) {
    if (el.shadowRoot && el.shadowRoot.activeElement) { el = el.shadowRoot.activeElement; continue }
    if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
      let inner = null
      try { inner = el.contentDocument && el.contentDocument.activeElement } catch (e) {}
      if (!inner) return { frame: true }
      el = inner
      continue
    }
    break
  }
  if (!el) return null
  const attrs = {}
  for (const a of Array.from(el.attributes || [])) attrs[a.name.toLowerCase()] = a.value
  if (el.type && !attrs.type) attrs.type = String(el.type)
  return { tag: el.tagName, attrs }
})()`

async function focusedField(
  session: BrowserSession,
  page: number | undefined,
): Promise<FieldFacts> {
  if (page === undefined) return UNREADABLE
  try {
    const { session: cdp } = await session.pages.getSession(page)
    const result = await cdp.Runtime.evaluate({
      expression: FOCUSED_FIELD_SCRIPT,
      returnByValue: true,
    })
    const value = result.result.value as
      | { frame?: boolean; tag?: string; attrs?: Record<string, string> }
      | null
      | undefined
    if (!value) return { sensitive: false, label: 'the page' }
    if (value.frame) {
      return { sensitive: true, label: 'a field inside an embedded frame' }
    }
    return fieldFacts(value.tag ?? 'input', value.attrs ?? {})
  } catch {
    return UNREADABLE
  }
}
