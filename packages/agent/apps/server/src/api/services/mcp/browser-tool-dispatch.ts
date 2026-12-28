/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Authoritative browser-tool dispatch:
 *
 *   MCP adapter -> guards -> execute -> effects -> observers
 *
 * Guards may reject, effects may enrich server state, and observers only
 * report. Effect and observer failures never replace the browser-tool result.
 */

import type { BrowserSession } from '@sumo/browser-core/core/session'
import type { BrowserOutputFileAccess } from '@sumo/browser-mcp/output-file'
import { withBrowserOutputFileAccess } from '@sumo/browser-mcp/output-file'
import {
  executeTool,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from '@sumo/browser-mcp/tools/framework'
import { logger } from '../../../lib/logger'
import type { ActiveConversationRun } from '../conversation-runs'
import type { ConversationTabGroups } from './conversation-tab-groups'
import { applyConversationTabs } from './effects/conversation-tabs'
import { noteScriptCall } from './effects/script-streak'
import { applyTabGroups } from './effects/tab-groups'
import { guardConversationRunning } from './guards/conversation-running'
import { guardReadOnly } from './guards/read-only'
import type { RunHomePages } from './run-home-page'

const BROWSER_TOOL_TIMEOUT_MS = 120_000

/** The run's own pages on the desktop; a phone keeps its own (phone-cdp.ts). */
type RunPages = Pick<RunHomePages, 'take' | 'current' | 'noteDriven'>

export interface BrowserMcpLeaseScope {
  conversationId: string
  outputFileAccess: BrowserOutputFileAccess
}

export interface BrowserToolPageTrace {
  /** Only pages created by this call; these are eligible for agent grouping. */
  readonly created: Set<number>
  /** The run's home page this call loaded instead of a new tab. */
  home?: { pageId: number; url?: string }
}

export interface BrowserToolCall {
  tool: ToolDefinition
  args: Record<string, unknown>
  context: ToolContext
  lease?: BrowserMcpLeaseScope
  run?: ActiveConversationRun
  readOnly: boolean
  source: string
  trace: BrowserToolPageTrace
  tabGroups: Pick<ConversationTabGroups, 'addCreatedPages' | 'adoptOpened'>
  /** The run's first page open loads in the tab it was sent from. */
  homePages?: RunPages
  /**
   * Sumo: the user's OK for steps that need one (consent/policy.ts). Runs
   * after the guards; null = go. It may wait for the user's answer.
   */
  consent?: BrowserToolConsent
}

export interface BrowserToolConsent {
  check(call: BrowserToolCall): Promise<ToolResult | null>
  /** For run's own page opens: a refusal text, or undefined to go. */
  openUrlCheck?: (url: string) => string | undefined
  /** Whether typing and clicks go at a person's pace now (Social media mode). */
  humanInput?: () => boolean
}

export interface BrowserToolEffectContext {
  call: BrowserToolCall
  result: ToolResult
  durationMs: number
}

export interface BrowserToolObserverContext {
  call: BrowserToolCall
  result?: ToolResult
  error?: unknown
  durationMs: number
}

export type BrowserToolGuard = (call: BrowserToolCall) => ToolResult | null
export type BrowserToolEffect = (
  context: BrowserToolEffectContext,
) => ToolResult | undefined | Promise<ToolResult | undefined>
export type BrowserToolObserver = (
  context: BrowserToolObserverContext,
) => void | Promise<void>

interface NamedToolGuard {
  name: string
  run: BrowserToolGuard
}

interface NamedToolEffect {
  name: string
  run: BrowserToolEffect
}

interface NamedToolObserver {
  name: string
  run: BrowserToolObserver
}

const GUARDS: readonly NamedToolGuard[] = [
  { name: 'conversation-running', run: guardConversationRunning },
  { name: 'read-only', run: guardReadOnly },
]

const EFFECTS: readonly NamedToolEffect[] = [
  { name: 'conversation-tabs', run: applyConversationTabs },
  { name: 'tab-groups', run: applyTabGroups },
]

const OBSERVERS: readonly NamedToolObserver[] = []

/** Dispatches one browser tool through the ordered server-owned pipeline. */
export async function dispatchBrowserTool(
  input: Omit<BrowserToolCall, 'trace'>,
): Promise<ToolResult> {
  const call: BrowserToolCall = {
    ...input,
    trace: { created: new Set() },
  }
  const startedAt = performance.now()
  const durationMs = () => Math.round(performance.now() - startedAt)

  const rejection = runGuards(call) ?? (await call.consent?.check(call)) ?? null
  if (rejection) {
    const noted = noteScriptCall(call, rejection) ?? rejection
    await runObservers({ call, result: noted, durationMs: durationMs() })
    return noted
  }

  try {
    const result = homeOpenResult(call, await executeBrowserTool(call))
    collectDeclaredPageEffects(call, result)
    const effected =
      noteScriptCall(
        call,
        await runEffects({ call, result, durationMs: durationMs() }),
      ) ?? result
    await runObservers({ call, result: effected, durationMs: durationMs() })
    return effected
  } catch (error) {
    noteScriptCall(call, undefined)
    await runObservers({ call, error, durationMs: durationMs() })
    throw error
  }
}

/** Returns the first rejection in declared guard order. */
export function runGuards(
  call: BrowserToolCall,
  guards: readonly NamedToolGuard[] = GUARDS,
): ToolResult | null {
  for (const guard of guards) {
    const rejection = guard.run(call)
    if (rejection) return rejection
  }
  return null
}

/** Runs ordered effects while preserving the latest valid tool result. */
export async function runEffects(
  context: BrowserToolEffectContext,
  effects: readonly NamedToolEffect[] = EFFECTS,
): Promise<ToolResult> {
  let result = context.result
  for (const effect of effects) {
    try {
      result = (await effect.run({ ...context, result })) ?? result
    } catch (error) {
      logger.warn('Browser MCP effect failed', {
        tool: context.call.tool.name,
        conversationId: context.call.run?.conversationId,
        effect: effect.name,
        error: errorText(error),
      })
    }
  }
  return result
}

async function runObservers(
  context: BrowserToolObserverContext,
  observers: readonly NamedToolObserver[] = OBSERVERS,
): Promise<void> {
  for (const observer of observers) {
    try {
      await observer.run(context)
    } catch (error) {
      logger.warn('Browser MCP observer failed', {
        tool: context.call.tool.name,
        conversationId: context.call.run?.conversationId,
        observer: observer.name,
        error: errorText(error),
      })
    }
  }
}

async function executeBrowserTool(call: BrowserToolCall): Promise<ToolResult> {
  const signals = [
    call.context.signal,
    call.run?.signal,
    AbortSignal.timeout(BROWSER_TOOL_TIMEOUT_MS),
  ].filter((signal): signal is AbortSignal => signal !== undefined)
  const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals)
  const session = call.run
    ? trackBrowserSessionPages(
        call.context.session,
        call.trace,
        call.run,
        call.homePages,
      )
    : call.context.session

  return await withBrowserOutputFileAccess(call.lease?.outputFileAccess, () =>
    executeTool(call.tool, call.args, {
      ...call.context,
      session,
      signal,
      ...(call.consent?.openUrlCheck && {
        openUrlCheck: call.consent.openUrlCheck,
      }),
      ...(call.consent?.humanInput?.() && { humanInput: true }),
    }),
  )
}

/** Item 17 h: `tabs new` says it loaded in the task's own tab, not a new one. */
function homeOpenResult(call: BrowserToolCall, result: ToolResult): ToolResult {
  const home = call.trace.home
  if (!home || result.isError || call.tool.name !== 'tabs') return result
  const where = `page ${home.pageId}, the tab this task was sent from`
  const text = home.url
    ? `opened ${home.url} in ${where}. The task works in this tab (its earlier page is one Back away); open another tab only when the task needs two pages at once.`
    : `${where}, is the task's page: go where the task needs with navigate on page ${home.pageId}. Open another tab only when the task needs two pages at once.`
  return { ...result, content: [{ type: 'text', text }] }
}

function collectDeclaredPageEffects(
  call: BrowserToolCall,
  result: ToolResult,
): void {
  const action =
    typeof call.args.action === 'string' ? call.args.action : undefined
  if (call.tool.name !== 'tabs' || action !== 'new') return
  const page = asRecord(result.structuredContent)?.page
  const pageId =
    typeof page === 'number'
      ? page
      : typeof asRecord(page)?.pageId === 'number'
        ? (asRecord(page)?.pageId as number)
        : undefined
  if (pageId === undefined) return
  call.trace.created.add(pageId)
}

/**
 * Wraps one call's BrowserSession so the open-ended `run` tool emits page facts
 * without mutating the shared session or leaking data across conversations.
 */
function trackBrowserSessionPages(
  session: BrowserSession,
  trace: BrowserToolPageTrace,
  run: ActiveConversationRun,
  homePages?: RunPages,
): BrowserSession {
  // A tab or window comes in front only for a user who is watching the run.
  const isWatched = async () =>
    !homePages || !!(await homePages.current(run, session.pages))?.isActive
  const trackedPages = new Proxy(session.pages, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value

      // The user may be in another tab: the run's own is its active one.
      if (property === 'getActive' && homePages) {
        return () => homePages.current(run, target)
      }
      if (property === 'newPage') {
        return async (...args: unknown[]) => {
          // Creation is published before load waits or the rest of a `run`
          // script. A later tool failure cannot undo the tab that already exists.
          const options = args[1] as Parameters<
            BrowserSession['pages']['newPage']
          >[1]
          // The run works in the tab it was sent from; its first
          // open loads there, so no new tab and no tab outside the group.
          const home = await homePages?.take(run, target)
          if (home !== undefined) {
            const url = typeof args[0] === 'string' ? args[0] : undefined
            const loads = url !== undefined && url !== 'about:blank'
            if (loads) await session.nav(home).goto(url)
            trace.home = { pageId: home, ...(loads && { url }) }
            return home
          }
          const background =
            options?.background !== false || !(await isWatched())
          const pageId = await Reflect.apply(value, target, [
            args[0],
            {
              ...options,
              background,
              onCreated: (tabId: number) => {
                run.associateTabs([tabId])
                homePages?.noteDriven(run, tabId)
                options?.onCreated?.(tabId)
              },
            },
          ])
          if (typeof pageId === 'number') {
            trace.created.add(pageId)
          }
          return pageId
        }
      }
      return value.bind(target)
    },
  })

  return new Proxy(session, {
    get(target, property) {
      if (property === 'pages') return trackedPages
      if (property === 'windows') {
        return raisedWhenWatched(target.windows, isWatched)
      }
      const value = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      return value.bind(target)
    },
  })
}

/** The windows, of which one comes in front only for a user who is watching. */
function raisedWhenWatched(
  windows: BrowserSession['windows'],
  isWatched: () => Promise<boolean>,
): BrowserSession['windows'] {
  return new Proxy(windows, {
    get(target, property) {
      if (property === 'activate') {
        return async (windowId: number) => {
          if (await isWatched()) await target.activate(windowId)
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
