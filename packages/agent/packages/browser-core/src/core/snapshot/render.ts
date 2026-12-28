import { CUT, MAX_URL_CHARS, type SeenLink } from '../seen-links'
import type { AXNode } from './ax-types'
import type { DocumentId, FrameId, RefMap } from './refs'
import { INTERACTIVE_ROLES, ROOT_ROLES, SKIP_ROLES, VALUE_ROLES } from './roles'

const IFRAME_ROLES: ReadonlySet<string> = new Set(['Iframe', 'iframe'])

export interface IframeStitch {
  /** The iframe element, used to resolve its child frameId for stitching. */
  backendNodeId: number
  /** Index of the `- iframe` line within this render's output, for splicing child content. */
  lineIndex: number
  /** Absolute indent depth of the iframe line. */
  depth: number
}

export interface RenderResult {
  text: string
  iframes: IframeStitch[]
}

/**
 * Why an element reads as clickable (cursor:pointer, onclick, ...), from the DOM
 * scan, with the words a user sees on it as `text`.
 */
export type CursorHit = string[] & { text?: string }

export interface RenderOptions {
  /** Shared across all frames of a page so refs form one global namespace. */
  refs: RefMap
  frameId?: FrameId
  documentId?: DocumentId
  /** backendNodeId → reasons, from the DOM cursor-augmentation pass. */
  cursorHits?: Map<number, CursorHit>
  /**
   * Told of each link with its whole address, which the line may show cut.
   * `page`: the page it is on; empty for a child frame's, whose words are not the page's own.
   */
  onLink?: (link: SeenLink) => void
  /** Extra indent levels to prepend (used when splicing a child frame under its iframe line). */
  baseDepth?: number
}

/** Renders a CDP accessibility tree into the canonical agent-facing snapshot. */
export function renderSnapshot(
  nodes: AXNode[],
  opts: RenderOptions,
): RenderResult {
  const byId = new Map<string, AXNode>()
  for (const node of nodes) byId.set(node.nodeId, node)

  const base = opts.baseDepth ?? 0
  const lines: string[] = []
  const iframes: IframeStitch[] = []
  const ctx: LineContext = { opts, byId, page: pageForPaths(nodes, opts) }

  const visit = (nodeId: string, depth: number): void => {
    const node = byId.get(nodeId)
    if (!node) return

    const role = node.ignored ? undefined : strVal(node.role)
    const name = strVal(node.name)
    const isCursorHit =
      node.backendDOMNodeId !== undefined &&
      (opts.cursorHits?.has(node.backendDOMNodeId) ?? false)

    if (isDropped(role, name, isCursorHit)) {
      for (const childId of node.childIds ?? []) visit(childId, depth)
      return
    }

    if (role && IFRAME_ROLES.has(role)) {
      let line = `${'  '.repeat(base + depth)}- iframe`
      if (name) line += ` ${JSON.stringify(name)}`
      lines.push(line)
      if (node.backendDOMNodeId !== undefined) {
        iframes.push({
          backendNodeId: node.backendDOMNodeId,
          lineIndex: lines.length - 1,
          depth: base + depth,
        })
      }
      return
    }

    lines.push(formatLine(node, role as string, name, base + depth, ctx))
    for (const childId of node.childIds ?? []) visit(childId, depth + 1)
  }

  for (const rootId of entryNodeIds(nodes)) visit(rootId, 0)

  return { text: lines.join('\n'), iframes }
}

/** Where to begin the walk: document roots if present, else the first node. */
function entryNodeIds(nodes: AXNode[]): string[] {
  const roots = nodes
    .filter((n) => ROOT_ROLES.has(strVal(n.role)))
    .map((n) => n.nodeId)
  if (roots.length > 0) return roots
  return nodes[0] ? [nodes[0].nodeId] : []
}

function isDropped(
  role: string | undefined,
  name: string,
  isCursorHit: boolean,
): boolean {
  if (!role) return true
  if (SKIP_ROLES.has(role) || ROOT_ROLES.has(role)) return true
  // Unnamed generic containers carry no meaning unless they're cursor-interactive.
  if ((role === 'generic' || role === 'group') && !name && !isCursorHit) {
    return true
  }
  return false
}

interface LineContext {
  opts: RenderOptions
  byId: Map<string, AXNode>
  /** The main frame's page, when its same-origin links are written as paths. */
  page?: URL
}

function formatLine(
  node: AXNode,
  role: string,
  name: string,
  depth: number,
  ctx: LineContext,
): string {
  const { opts, page } = ctx
  const backendNodeId = node.backendDOMNodeId
  const cursorReasons =
    backendNodeId !== undefined
      ? opts.cursorHits?.get(backendNodeId)
      : undefined

  let line = `${'  '.repeat(depth)}- ${role}`
  // A nameless clickable element shows its words; its ref keeps the empty name.
  const label =
    name ||
    (cursorReasons && !INTERACTIVE_ROLES.has(role)
      ? cursorReasons.text || textUnder(node, ctx)
      : '')
  if (label) line += ` ${JSON.stringify(label)}`

  for (const state of formatStates(node)) line += ` [${state}]`

  if (role === 'link') {
    const href = propVal(node, 'url')
    // Before the ref, which grep keeps at the end of a line it shortens.
    if (href) {
      line += ` [url=${JSON.stringify(linkUrl(href, page))}]`
      opts.onLink?.({ name: label, href, page: page?.href ?? '' })
    }
  }

  const actionable =
    backendNodeId !== undefined &&
    (INTERACTIVE_ROLES.has(role) || cursorReasons !== undefined)

  if (actionable) {
    const ref = opts.refs.mint({
      backendNodeId: backendNodeId as number,
      role,
      name,
      documentId: opts.documentId,
      frameId: opts.frameId,
    })
    line += ` [ref=${ref}]`
  }
  if (cursorReasons !== undefined) {
    line += cursorReasons.includes('draggable')
      ? ' [draggable]'
      : ' [cursor=pointer]'
  }

  if (VALUE_ROLES.has(role)) {
    const value = strVal(node.value)
    if (value) line += `: ${JSON.stringify(value)}`
  }

  return line
}

/*
 * checked and pressed are three-state: the browser answers 'true', 'false' or 'mixed' as
 * words, not as a boolean. Read as a boolean, a ticked box never shows [checked], and the
 * agent clicks it again to confirm the tick.
 */
function triState(v: unknown, on: string, mixed: string): string | undefined {
  if (v === true || v === 'true') return on
  return v === 'mixed' ? mixed : undefined
}

function addState(states: string[], state: string | undefined): void {
  if (state) states.push(state)
}

function formatStates(node: AXNode): string[] {
  const states: string[] = []
  for (const prop of node.properties ?? []) {
    const v = prop.value.value
    switch (prop.name) {
      case 'checked':
        addState(states, triState(v, 'checked', 'indeterminate'))
        break
      case 'pressed':
        addState(states, triState(v, 'pressed', 'partly pressed'))
        break
      case 'disabled':
        if (v === true) states.push('disabled')
        break
      case 'expanded':
        if (v === true) states.push('expanded')
        else if (v === false) states.push('collapsed')
        break
      case 'required':
        if (v === true) states.push('required')
        break
      case 'selected':
        if (v === true) states.push('selected')
        break
      case 'level':
        states.push(`level=${v}`)
        break
      default:
        break
    }
  }
  return states
}

/*
 * Nameless clickable elements. A div with a click handler
 * takes no name from its contents, and text lines are not rendered, so "Add to
 * cart" and "Buy now" both read as a bare generic. The DOM scan gives the words a
 * user sees on it; where it has none (text in a shadow root), the words of the
 * tree's text under it are used. Words inside a nested target stay with that
 * target.
 */
const MAX_LABEL_CHARS = 100

function textUnder(node: AXNode, ctx: LineContext): string {
  const words: string[] = []
  let chars = 0
  const walk = (ids: string[] | undefined): void => {
    for (const id of ids ?? []) {
      if (chars > MAX_LABEL_CHARS) return
      const child = ctx.byId.get(id)
      if (!child || isTarget(child, ctx.opts)) continue
      if (strVal(child.role) !== 'StaticText') {
        walk(child.childIds)
        continue
      }
      if (child.ignored) continue
      for (const word of strVal(child.name).split(/\s+/)) {
        if (!word) continue
        words.push(word)
        chars += word.length + 1
      }
    }
  }
  walk(node.childIds)
  const text = words.join(' ')
  return text.length > MAX_LABEL_CHARS
    ? `${text.slice(0, MAX_LABEL_CHARS).trim()}…`
    : text
}

/** A node that gets its own ref line, and so keeps its own words. */
function isTarget(node: AXNode, opts: RenderOptions): boolean {
  const id = node.backendDOMNodeId
  const role = strVal(node.role)
  if (node.ignored || id === undefined || !role) return false
  if (SKIP_ROLES.has(role) || ROOT_ROLES.has(role)) return false
  return INTERACTIVE_ROLES.has(role) || (opts.cursorHits?.has(id) ?? false)
}

/*
 * Link URLs. Each link line says where it goes,
 * so the agent need not click to find out. In the main frame, a link on the
 * page's own origin is written as its path, query and fragment, which resolve
 * against the snapshot's url. A child frame's links stay whole: the reader does
 * not see that frame's url.
 */

function pageForPaths(nodes: AXNode[], opts: RenderOptions): URL | undefined {
  if (opts.frameId !== undefined) return undefined
  const root = nodes.find((n) => ROOT_ROLES.has(strVal(n.role)))
  const href = root ? propVal(root, 'url') : ''
  if (!href) return undefined
  try {
    return new URL(href)
  } catch {
    return undefined
  }
}

function linkUrl(href: string, page: URL | undefined): string {
  const shown = (page && samePagePath(href, page)) ?? href
  return shown.length > MAX_URL_CHARS
    ? `${shown.slice(0, MAX_URL_CHARS)}${CUT}`
    : shown
}

/**
 * `href` from its path on, as the page wrote it; undefined for another origin,
 * scheme or port, a non-http link, or a path that would read as another host
 * (`//x` or `/\x` resolve as a host against the page url).
 */
function samePagePath(href: string, page: URL): string | undefined {
  let link: URL
  try {
    link = new URL(href)
  } catch {
    return undefined
  }
  if (link.protocol !== 'http:' && link.protocol !== 'https:') return undefined
  if (link.origin !== page.origin || !href.startsWith(link.origin)) {
    return undefined
  }
  const rest = href.slice(link.origin.length)
  if (rest && !'/?#'.includes(rest[0] as string)) return undefined
  const path = rest.startsWith('/') ? rest : `/${rest}`
  if (path.startsWith('//') || path.startsWith('/\\')) return undefined
  return path
}

function propVal(node: AXNode, name: string): string {
  const prop = node.properties?.find((p) => p.name === name)
  return typeof prop?.value.value === 'string' ? prop.value.value : ''
}

function strVal(value: AXNode['role']): string {
  return typeof value?.value === 'string' ? value.value : ''
}
