import {
  describeDialog,
  type PageSignals,
  type SignalMark,
} from '@sumo/browser-core/core/page-signals'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import {
  SLOW_NAVIGATION_MS,
  settleAfterAction,
} from '@sumo/browser-core/core/settle'
import type { SnapshotDiff } from '@sumo/browser-core/core/snapshot/diff'
import { TIMEOUTS } from '@sumo/shared/constants/timeouts'
import { type DiffDetail, formatDiffResult } from './tools/diff-format'
import { formatSnapshotResult, snapshotOrigin } from './tools/snapshot-format'

export type ContentItem =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

type PostAction =
  | SnapshotPostAction
  | { type: 'screenshot'; page: number }
  | DiffPostAction
  | { type: 'pages' }

type SnapshotPostAction = {
  type: 'snapshot'
  page: number
}

type DiffPostAction = {
  type: 'diff'
  page: number
  includeStructured?: boolean
  detail?: DiffDetail
  /** Taken before the action: the diff first waits for its effect to land. */
  settleMark?: SignalMark
}

/** The page signals of a session (absent on test doubles). */
export function pageSignals(session: BrowserSession): PageSignals | undefined {
  return (session.pages as { signals?: PageSignals } | undefined)?.signals
}

export interface ToolResultMetadata {
  tabId?: number
  /** Sumo: the size, in CSS pixels, of the view a screenshot shows. */
  view?: { width: number; height: number }
}

export interface ToolResult {
  content: ContentItem[]
  isError?: boolean
  metadata?: ToolResultMetadata
  structuredContent?: unknown
}

export interface ToolResponseOptions {
  postActionTimeoutMs?: number
}

export class ToolResponse {
  private content: ContentItem[] = []
  private hasError = false
  private structured: unknown
  private metadata: ToolResultMetadata | undefined
  private postActions: PostAction[] = []
  private postActionTimeoutMs: number

  constructor(options: ToolResponseOptions = {}) {
    this.postActionTimeoutMs =
      options.postActionTimeoutMs ?? TIMEOUTS.TOOL_POST_ACTION
  }

  text(value: string): void {
    this.content.push({ type: 'text', text: value })
  }

  image(data: string, mimeType: string): void {
    this.content.push({ type: 'image', data, mimeType })
  }

  error(message: string): void {
    this.hasError = true
    this.content.push({ type: 'text', text: message })
  }

  data(key: string, value: unknown): void
  data(obj: Record<string, unknown>): void
  data(keyOrObj: string | Record<string, unknown>, value?: unknown): void {
    const current = isRecord(this.structured) ? this.structured : {}
    if (typeof keyOrObj === 'string') {
      current[keyOrObj] = value
      this.structured = current
      return
    }
    Object.assign(current, keyOrObj)
    this.structured = current
  }

  /** Merges a returned ToolResult into this response during incremental tool migration. */
  appendResult(result: ToolResult): void {
    this.content.push(...result.content)
    if (result.isError) this.hasError = true
    if (result.metadata) {
      this.metadata = { ...this.metadata, ...result.metadata }
    }
    if ('structuredContent' in result) {
      if (isRecord(result.structuredContent)) {
        this.data(result.structuredContent)
      } else {
        this.structured = result.structuredContent
      }
    }
  }

  includeSnapshot(page: number): void {
    this.postActions.push({ type: 'snapshot', page })
  }

  includeScreenshot(page: number): void {
    this.postActions.push({ type: 'screenshot', page })
  }

  includeDiff(
    page: number,
    options: {
      includeStructured?: boolean
      detail?: DiffDetail
      settleMark?: SignalMark
    } = {},
  ): void {
    this.postActions.push({
      type: 'diff',
      page,
      includeStructured: options.includeStructured,
      detail: options.detail,
      ...(options.settleMark && { settleMark: options.settleMark }),
    })
  }

  /** A dialog holds the page: reading it would wait on the dialog, so read nothing. */
  dropPostActions(): void {
    this.postActions.length = 0
  }

  includePages(): void {
    this.postActions.push({ type: 'pages' })
  }

  private async runSessionPostAction(
    action: PostAction,
    session: BrowserSession,
  ): Promise<void> {
    switch (action.type) {
      case 'snapshot': {
        const { text, url } = await session.observe(action.page).snapshot()
        const origin = snapshotOrigin(
          url,
          session.pages.getInfo(action.page)?.url,
        )
        await this.appendSnapshotPostAction(action, text, origin)
        return
      }
      case 'screenshot': {
        const { session: pageSession } = await session.pages.getSession(
          action.page,
        )
        const result = await pageSession.Page.captureScreenshot({
          format: 'png',
          captureBeyondViewport: false,
        })
        this.text(`[Page ${action.page} screenshot]`)
        this.image(result.data, 'image/png')
        return
      }
      case 'diff': {
        const signals = pageSignals(session)
        if (action.settleMark && signals) {
          const { session: pageSession, targetId } =
            await session.pages.getSession(action.page)
          // A tab's main frame id is its target id.
          await settleAfterAction(
            signals,
            action.page,
            pageSession,
            targetId,
            action.settleMark,
          )
        }
        const dialog = signals?.dialog(action.page)
        if (dialog) {
          this.text(describeDialog(action.page, dialog))
          return
        }
        const d = await session.observe(action.page).diff()
        const origin =
          d.afterUrl ?? session.pages.getInfo(action.page)?.url ?? 'unknown'
        await this.appendDiffPostAction(action, d, origin)
        return
      }
      case 'pages': {
        const pages = await session.pages.list()
        if (pages.length === 0) {
          this.text('[Open pages] None')
        } else {
          const lines = pages.map(
            (p) =>
              `  ${p.pageId}. ${p.title || '(untitled)'} — ${p.url}${p.isActive ? ' [ACTIVE]' : ''}`,
          )
          this.text(`[Open pages]\n${lines.join('\n')}`)
        }
        return
      }
    }
  }

  private async appendSnapshotPostAction(
    action: SnapshotPostAction,
    snapshot: string,
    origin: string,
  ): Promise<void> {
    const formatted = await formatSnapshotResult(snapshot, origin)
    this.text(`[Page ${action.page} snapshot]\n${formatted.text}`)
  }

  private async appendDiffPostAction(
    action: DiffPostAction,
    diff: SnapshotDiff,
    origin: string,
  ): Promise<void> {
    const formatted = await formatDiffResult(diff, origin, action.detail)
    this.text(`[Page ${action.page} diff]\n${formatted.text}`)
    if (action.includeStructured) {
      this.data({
        changed: diff.changed,
        ...(diff.urlChanged && {
          urlChanged: true,
          beforeUrl: diff.beforeUrl,
          afterUrl: diff.afterUrl,
        }),
      })
    }
  }

  private async withTimeout<T>(task: Promise<T>, extraMs = 0): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        task,
        new Promise<T>((_, reject) => {
          timeoutId = setTimeout(() => {
            reject(new Error('Post-action timed out'))
          }, this.postActionTimeoutMs + extraMs)
        }),
      ])
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId)
    }
  }

  /** Builds a compact browser-tool result after running BrowserSession post-actions. */
  async buildForSession(session: BrowserSession): Promise<ToolResult> {
    if (this.postActions.length > 0) {
      this.text('\n--- Additional context (auto-included) ---')
    }

    for (const action of this.postActions) {
      try {
        // A settling diff gets the settle's own budget (its longest: a slow
        // navigation) on top of the read.
        const extra =
          action.type === 'diff' && action.settleMark
            ? SLOW_NAVIGATION_MS + 500
            : 0
        await this.withTimeout(
          this.runSessionPostAction(action, session),
          extra,
        )
      } catch {
        // Post-action failure doesn't fail the tool
      }
    }
    return this.toResult()
  }

  toResult(): ToolResult {
    return {
      content: this.content,
      ...(this.hasError && { isError: true }),
      ...(this.structured !== undefined && {
        structuredContent: this.structured,
      }),
      ...(this.metadata && { metadata: this.metadata }),
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
