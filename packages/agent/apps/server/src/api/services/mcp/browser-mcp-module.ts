/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { join } from 'node:path'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import { createBrowserMcpServer } from '@sumo/browser-mcp/mcp-server'
import type { BrowserOutputFileAccess } from '@sumo/browser-mcp/output-file'
import { BROWSER_TOOLS } from '@sumo/browser-mcp/registry'
import type {
  ToolContext,
  ToolDefinition,
} from '@sumo/browser-mcp/tools/framework'
import { tabs } from '@sumo/browser-mcp/tools/tabs'
import type { BrowserContext } from '@sumo/shared/schemas/browser-context'
import { z } from 'zod/v4'
import { logger } from '../../../lib/logger'
import { getSumoDir } from '../../../lib/sumo-dir'
import { shouldLogToolRegistration } from '../../../tools/registration-log-sampling'
import { type ConsentBroker, OUTSIDE_AGENTS_ID } from '../consent/broker'
import { decideBrowserCall } from '../consent/browser-call'
import { decideOpen } from '../consent/policy'
import type { ConversationRuns } from '../conversation-runs'
import type { KlavisService } from '../klavis'
import type { ServerActivity } from '../server-activity'
import {
  type BrowserToolConsent,
  dispatchBrowserTool,
} from './browser-tool-dispatch'
import {
  ConversationTabGroups,
  fileGroupTitles,
} from './conversation-tab-groups'
import { MCP_INSTRUCTIONS } from './mcp-prompt'
import { RunHomePages } from './run-home-page'

export { SUMO_TOOL_LEASE_HEADER } from '../../../lib/browser-tool-lease'

export interface BrowserMcpModuleDeps {
  version: string
  browserSession: BrowserSession
  conversationRuns: Pick<ConversationRuns, 'activeRun'>
  klavis?: KlavisService
  activity?: ServerActivity
  tabGroups?: RunTabGroups
  /**
   * Sumo: the user's OK (consent/policy.ts), for a chat's own agent and for
   * MCP clients outside the chat alike (their steps wait under
   * OUTSIDE_AGENTS_ID and are answered in the chat panel).
   */
  consent?: ConsentBroker
}

export interface BrowserToolLeaseInput {
  conversationId: string
  readOnly: boolean
  outputFileAccess: BrowserOutputFileAccess
  browserContext?: BrowserContext
  source?: string
  /**
   * SumoLink: the browser this lease drives when it is not the desktop's
   * (a phone's). Its chat's tools act there; tab grouping, a
   * desktop feature, is skipped.
   */
  browserSession?: BrowserSession
}

/**
 * Durable capability for one conversation. Run authority is deliberately not
 * stored here; each MCP call resolves and pins the canonical active run.
 */
export interface BrowserToolLease {
  readonly token: string
  updateBrowserContext(browserContext: BrowserContext | undefined): void
  revoke(): void
}

export interface CreateBrowserMcpServerInput {
  leaseToken?: string
  requestedReadOnly?: boolean
  includeStructuredContent?: boolean
}

interface LeaseRecord extends BrowserToolLeaseInput {
  token: string
}

const readOnlyTabs: ToolDefinition = {
  ...tabs,
  description:
    'Inspect browser tabs. `list` returns every open page and `active` returns the front page. Read-only mode cannot open or close tabs.',
  input: z
    .object({ action: z.enum(['list', 'active']).default('list') })
    .strict(),
  annotations: {
    ...tabs.annotations,
    readOnlyHint: true,
    destructiveHint: false,
  },
}

const READ_ONLY_BROWSER_TOOLS: readonly ToolDefinition[] = [
  readOnlyTabs,
  ...BROWSER_TOOLS.filter(
    (tool) => tool.name !== 'tabs' && tool.annotations?.readOnlyHint,
  ),
]

/**
 * Tools a phone cannot run: they call Sumo desktop's own DevTools domains (Tor,
 * Shields, History, tab groups), which the phone's browser does not have, so the
 * model would spend a turn on "'Tor.openWindow' wasn't found".
 */
const PHONE_MISSING_TOOLS = new Set([
  'sumo_tor_open',
  'sumo_tor_new_circuit',
  'sumo_shields_status',
  'sumo_shields_set',
  'history',
  'tab_groups',
])

/** A phone has no tab groups (PhoneCdpBackend): its leases group nothing. */
type RunTabGroups = Pick<
  ConversationTabGroups,
  | 'addCreatedPages'
  | 'adoptOpened'
  | 'placementFor'
  | 'setLinkedTabs'
  | 'isUnlinked'
  | 'openedTabs'
  | 'groupTitle'
  | 'groupTabs'
>

const NO_TAB_GROUPS: RunTabGroups = {
  placementFor: async () => undefined,
  setLinkedTabs: () => undefined,
  isUnlinked: () => false,
  addCreatedPages: () => {},
  adoptOpened: () => {},
  openedTabs: () => [],
  groupTitle: () => undefined,
  groupTabs: async () => [],
}

export class InvalidBrowserToolLeaseError extends Error {
  constructor() {
    super('Invalid or expired Sumo tool lease')
    this.name = 'InvalidBrowserToolLeaseError'
  }
}

/**
 * Deep server module behind `/mcp`: it owns leases, catalogue policy, ordered
 * dispatch, output grants, panel effects, and tab grouping. HTTP remains a thin
 * protocol adapter and both native and ACP agents use this one production path.
 */
export class BrowserMcpModule {
  private readonly leases = new Map<string, LeaseRecord>()
  private readonly tabGroups: RunTabGroups
  private readonly homePages = new RunHomePages()

  constructor(private readonly deps: BrowserMcpModuleDeps) {
    this.tabGroups =
      deps.tabGroups ??
      new ConversationTabGroups(
        deps.browserSession,
        // A conversation's group is found again after a restart.
        fileGroupTitles(join(getSumoDir(), 'agent-tab-groups.json')),
      )
  }

  createLease(input: BrowserToolLeaseInput): BrowserToolLease {
    const record: LeaseRecord = { ...input, token: crypto.randomUUID() }
    this.leases.set(record.token, record)
    return {
      token: record.token,
      updateBrowserContext: (browserContext) => {
        if (this.leases.get(record.token) === record) {
          record.browserContext = browserContext
        }
      },
      // Revocation prevents new transports from recovering this capability.
      // Existing request-scoped servers keep their captured scope; the active
      // conversation guard remains their execution authority.
      revoke: () => {
        if (this.leases.get(record.token) === record) {
          this.leases.delete(record.token)
        }
      },
    }
  }

  /** Validates transport admission; tool dispatch never rechecks this token. */
  validateLeaseToken(token: string): void {
    if (!this.leases.has(token)) throw new InvalidBrowserToolLeaseError()
  }

  createMcpServer(input: CreateBrowserMcpServerInput = {}) {
    const lease = input.leaseToken
      ? this.leases.get(input.leaseToken)
      : undefined
    if (input.leaseToken && !lease) throw new InvalidBrowserToolLeaseError()

    // The query may further restrict a caller but can never weaken a lease.
    const readOnly = Boolean(lease?.readOnly || input.requestedReadOnly)
    const source = lease?.source ?? 'mcp'
    const allTools = readOnly ? READ_ONLY_BROWSER_TOOLS : BROWSER_TOOLS
    const tools = lease?.browserSession
      ? allTools.filter((tool) => !PHONE_MISSING_TOOLS.has(tool.name))
      : allTools
    const selectedServerNames = lease?.browserContext?.enabledMcpServers ?? []

    const server = createBrowserMcpServer({
      name: 'sumo_mcp',
      title: 'Sumo MCP server',
      version: this.deps.version,
      browserSession: lease?.browserSession ?? this.deps.browserSession,
      defaultWindowId: lease?.browserContext?.windowId,
      instructions: MCP_INSTRUCTIONS,
      registration: {
        tools,
        includeStructuredContent: input.includeStructuredContent ?? false,
        sessionIdentity: !lease,
        executor: (tool, args, context) =>
          this.execute(lease, readOnly, source, tool, args, context),
        logger,
        onToolExecutionStart: () => this.deps.activity?.beginMcpToolExecution(),
        onToolExecutionEnd: () => this.deps.activity?.endMcpToolExecution(),
        shouldLogToolRegistration,
        source,
      },
    })

    this.deps.klavis?.registerMcpTools(
      server,
      { selectedServerNames },
      {
        // Managed connectors bypass the browser executor, so repeat the two
        // endpoint-wide guards at that protocol seam.
        authorizeCall: () => {
          if (
            lease &&
            !this.deps.conversationRuns.activeRun(lease.conversationId)
          ) {
            return 'MCP tools require an active conversation run.'
          }
          if (readOnly) {
            return 'Managed connector tools are unavailable in read-only mode.'
          }
          return undefined
        },
      },
    )
    return server
  }

  private async execute(
    lease: LeaseRecord | undefined,
    readOnly: boolean,
    source: string,
    tool: ToolDefinition,
    args: Record<string, unknown>,
    context: ToolContext,
  ) {
    // Resolve once and carry this exact handle through execution. If another
    // turn starts before effects run, its record-identity check rejects them.
    const run = lease
      ? this.deps.conversationRuns.activeRun(lease.conversationId)
      : undefined
    const tabGroups = lease?.browserSession ? NO_TAB_GROUPS : this.tabGroups
    // Sumo: the run's new tabs open inside its group, in the
    // group's window. Read first: it also notes tabs dragged out of the group
    // since the last step, so the check below already refuses them.
    const placement = run ? await tabGroups.placementFor(run) : undefined
    // Sumo: a tab the user unlinked in the assistant window, or
    // dragged out of the run's group, is no longer the run's to drive.
    const tabId =
      run && typeof args.page === 'number'
        ? context.session.pages.getInfo(args.page)?.tabId
        : undefined
    if (
      run &&
      tabId !== undefined &&
      tabGroups.isUnlinked(run.conversationId, tabId)
    ) {
      return {
        content: [
          {
            type: 'text' as const,
            text: `Page ${args.page} was unlinked from this task by the user, so this run no longer drives it. Work in the task's own tabs, or ask the user to link it again in the assistant window.`,
          },
        ],
        isError: true,
      }
    }
    // Once the run moved or acted on the tab it was sent from, a
    // later page open is a real second page and gets a new tab.
    if (run && tabId !== undefined && !tool.annotations?.readOnlyHint) {
      this.homePages.noteDriven(run, tabId)
    }
    const result = await dispatchBrowserTool({
      tool,
      args,
      context: placement ? { ...context, ...placement } : context,
      lease,
      run,
      readOnly,
      source,
      tabGroups,
      // A start tab dragged out of the group is no longer the run's.
      ...(!lease?.browserSession && {
        homePages: {
          current: (active, pages) => this.homePages.current(active, pages),
          noteDriven: (active, tabId) =>
            this.homePages.noteDriven(active, tabId),
          take: (active, pages) =>
            active.homeTabIds.some((home) =>
              tabGroups.isUnlinked(active.conversationId, home),
            )
              ? Promise.resolve(undefined)
              : this.homePages.take(active, pages),
        },
      }),
      consent: this.consentFor(lease?.conversationId ?? OUTSIDE_AGENTS_ID, run),
    })
    // A phone's chat remembers its tab for History, and knows it by this address.
    if (run && lease?.browserSession && typeof args.page === 'number') {
      const url = context.session.pages.getInfo(args.page)?.url
      if (url) run.notePage(url)
    }
    return result
  }

  /** Sumo: the tabs linked in the conversation's assistant window. */
  setLinkedTabs(
    conversationId: string,
    tabIds: readonly number[],
    was?: readonly number[],
  ): void {
    this.tabGroups.setLinkedTabs(conversationId, tabIds, was)
  }

  /**
   * The run's group is made around the tab it was sent from the
   * moment the run starts, not at its first browser step. Detached; desktop
   * chats only (a phone's chat service never calls it).
   */
  startRunTabs(conversationId: string): void {
    const run = this.deps.conversationRuns.activeRun(conversationId)
    if (run) void this.tabGroups.placementFor(run)
  }

  /** Whether the user is watching: the tab the run works in is the one in front. */
  async isRunWatched(conversationId: string): Promise<boolean> {
    const run = this.deps.conversationRuns.activeRun(conversationId)
    if (!run) return true
    const { pages } = this.deps.browserSession
    return !!(await this.homePages.current(run, pages))?.isActive
  }

  /** A tab the run opened outside of its browser tools. */
  noteRunTab(conversationId: string, tabId: number): void {
    const run = this.deps.conversationRuns.activeRun(conversationId)
    if (run) this.homePages.noteDriven(run, tabId)
  }

  /** The tabs this conversation's runs opened themselves. */
  runOpenedTabs(conversationId: string): number[] {
    return this.tabGroups.openedTabs(conversationId)
  }

  /** The title of the conversation's tab group, if any. */
  runGroupTitle(conversationId: string): string | undefined {
    return this.tabGroups.groupTitle(conversationId)
  }

  /** The open tabs of the conversation's group, after a restart too. */
  runGroupTabs(conversationId: string): Promise<number[]> {
    return this.tabGroups.groupTabs(conversationId)
  }

  private consentFor(
    conversationId: string,
    run: { signal: AbortSignal } | undefined,
  ): BrowserToolConsent | undefined {
    const broker = this.deps.consent
    if (!broker) return undefined
    return {
      check: async (call) => {
        const verdict = await decideBrowserCall(broker.scope(conversationId), {
          toolName: call.tool.name,
          args: call.args,
          readOnly: Boolean(call.tool.annotations?.readOnlyHint),
          session: call.context.session,
        })
        return broker.settle(
          conversationId,
          verdict,
          run?.signal ?? call.context.signal,
        )
      },
      openUrlCheck: (url) => {
        const verdict = decideOpen(broker.scope(conversationId), url)
        if (verdict.verdict === 'allow') return undefined
        if (verdict.verdict === 'refuse') return verdict.reason
        return `run opens only the sites the user is on or named. To open ${url}, use navigate: it asks the user first.`
      },
      humanInput: () => broker.scope(conversationId).mode === 'social',
    }
  }
}
