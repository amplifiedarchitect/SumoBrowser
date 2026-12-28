import {
  describeDialog,
  type PendingDialog,
} from '@sumo/browser-core/core/page-signals'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import type { TypeOf, ZodObject, ZodRawShape } from 'zod/v4'
import {
  type ContentItem,
  pageSignals,
  type ToolResult as ResponseToolResult,
  ToolResponse,
} from '../response'

export type ToolInputSchema = ZodObject<ZodRawShape>
export type ToolOutputSchema = ZodObject<ZodRawShape>

export interface ToolContext {
  session: BrowserSession
  defaultWindowId?: number
  defaultTabGroupId?: string
  signal?: AbortSignal
  /**
   * Sumo: for a chat's own assistant, whether run may open this address
   * (the user's sites only); returns a refusal text, or undefined to go.
   */
  openUrlCheck?: (url: string) => string | undefined
  /** Sumo: type, press and click at a person's pace (Social media mode). */
  humanInput?: boolean
}

export type ContentBlock = ContentItem
export type ToolResult = ResponseToolResult

export interface ToolAnnotations {
  /**
   * Human-readable display name shown in MCP clients (e.g. Claude Desktop's
   * tool call UI). Required for Claude Directory listings.
   */
  title?: string
  readOnlyHint?: boolean
  /**
   * True when the tool may modify or delete state, files, or data.
   * Meaningful only when readOnlyHint is not true. Destructive tools
   * always prompt the user before running in MCP clients that respect the
   * hint.
   */
  destructiveHint?: boolean
  /** True when repeated calls with the same args produce the same effect. */
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export interface ToolDefinition {
  name: string
  description: string
  input: ToolInputSchema
  output?: ToolOutputSchema
  annotations?: ToolAnnotations
  handler: (
    args: Record<string, unknown>,
    ctx: ToolContext,
    response: ToolResponse,
  ) => Promise<ToolResult | undefined>
}

export function defineTool<S extends ToolInputSchema>(def: {
  name: string
  description: string
  input: S
  output?: ToolOutputSchema
  annotations?: ToolAnnotations
  handler: (
    args: TypeOf<S>,
    ctx: ToolContext,
    response: ToolResponse,
  ) => Promise<ToolResult | undefined>
}): ToolDefinition {
  return def as unknown as ToolDefinition
}

export function textResult(text: string, structured?: unknown): ToolResult {
  return {
    content: [{ type: 'text', text }],
    ...(structured !== undefined && { structuredContent: structured }),
  }
}

/**
 * Why a page shows the browser's error page ("This site can't be reached"),
 * or undefined: loaded, still loading, or a session that cannot tell.
 */
export async function loadFailure(
  ctx: ToolContext,
  page: number,
): Promise<string | undefined> {
  try {
    return await ctx.session.nav(page).failure()
  } catch {
    return undefined
  }
}

export function errorResult(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

export function clampTimeout(
  value: number | undefined,
  defaultMs: number,
  maxMs: number,
): number {
  if (value === undefined) return defaultMs
  if (!Number.isFinite(value) || value <= 0) return defaultMs
  return Math.min(Math.round(value), maxMs)
}

export function abortableDelay(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    const timeout = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    const onAbort = () => {
      cleanup()
      clearTimeout(timeout)
      reject(abortError(signal?.reason))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError(signal.reason)
}

/** Races tool work against cancellation, including CDP calls that do not accept AbortSignal. */
async function abortable<T>(
  operation: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  throwIfAborted(signal)
  if (!signal) return operation

  let cleanup = () => {}
  const aborted = new Promise<never>((_, reject) => {
    const onAbort = () => reject(abortError(signal.reason))
    signal.addEventListener('abort', onAbort, { once: true })
    cleanup = () => signal.removeEventListener('abort', onAbort)
  })

  try {
    return await Promise.race([operation, aborted])
  } finally {
    cleanup()
    void operation.catch(() => {})
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function abortError(reason?: unknown): Error {
  if (reason instanceof Error) return reason
  const error = new Error(
    reason === undefined ? 'The operation was aborted.' : String(reason),
  )
  error.name = 'AbortError'
  return error
}

/** Tools that work beside an open dialog: they never wait on the page itself. */
const WORKS_BESIDE_DIALOG = new Set(['tabs', 'sumo_tor_open'])

function answersDialog(name: string, args: Record<string, unknown>): boolean {
  return (
    name === 'act' &&
    (args.kind === 'dialog_accept' || args.kind === 'dialog_dismiss')
  )
}

function dialogResult(page: number, dialog: PendingDialog): ToolResult {
  return textResult(describeDialog(page, dialog), {
    dialog: { page, type: dialog.type, message: dialog.message },
  })
}

/** Validate args, run the handler, and convert any failure into an instructive error result. */
export async function executeTool(
  def: ToolDefinition,
  rawArgs: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  throwIfAborted(ctx.signal)
  const parsed = def.input.safeParse(rawArgs ?? {})
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ')
    return errorResult(`Invalid arguments for ${def.name}: ${detail}`)
  }

  const args = parsed.data as Record<string, unknown>
  const page = typeof args.page === 'number' ? args.page : undefined
  // A JavaScript dialog freezes its page: any command sent to it waits until
  // the dialog closes. Say so instead of hanging (it would wait out the
  // whole tool timeout), and stop waiting if one opens mid-step.
  const signals =
    page !== undefined &&
    !WORKS_BESIDE_DIALOG.has(def.name) &&
    !answersDialog(def.name, args)
      ? pageSignals(ctx.session)
      : undefined
  if (signals && page !== undefined) {
    const open = signals.dialog(page)
    if (open) return withTabId(dialogResult(page, open), ctx, page)
  }

  const response = new ToolResponse()
  try {
    const running = def.handler(args, ctx, response)
    const opened =
      signals && page !== undefined ? signals.nextDialog(page) : null
    let result: ToolResult | undefined
    try {
      result = await abortable(
        opened
          ? Promise.race([
              running,
              opened.promise.then((dialog) => {
                // The step waits on the dialog; it finishes once answered.
                void running.catch(() => {})
                response.dropPostActions()
                return dialogResult(page as number, dialog)
              }),
            ])
          : running,
        ctx.signal,
      )
    } finally {
      opened?.cancel()
    }
    if (result) response.appendResult(result)
    throwIfAborted(ctx.signal)
  } catch (err) {
    if (ctx.signal?.aborted || isAbortError(err)) throw err
    response.error(
      `${def.name} failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  }

  throwIfAborted(ctx.signal)
  const result = await abortable(
    response.buildForSession(ctx.session),
    ctx.signal,
  )
  throwIfAborted(ctx.signal)

  return page === undefined ? result : withTabId(result, ctx, page)
}

function withTabId(
  result: ToolResult,
  ctx: ToolContext,
  page: number,
): ToolResult {
  const tabId = (
    ctx.session.pages as { getTabId?: (pageId: number) => number | undefined }
  ).getTabId?.(page)
  if (tabId !== undefined) {
    result.metadata = { ...result.metadata, tabId }
  }
  return result
}
