/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Browser } from '@sumo/browser-core/browser'
import {
  type BrowserOutputFileAccess,
  createBrowserOutputFileAccess,
} from '@sumo/browser-mcp/output-file'
import { LLM_PROVIDERS } from '@sumo/shared/schemas/llm'
import {
  createAgentUIStream,
  createUIMessageStream,
  createUIMessageStreamResponse,
  type UIMessage,
  type UIMessageChunk,
} from 'ai'
import { AiSdkAgent } from '../../agent/ai-sdk-agent'
import { toChatErrorText } from '../../agent/chat-error'
import { formatUserMessage } from '../../agent/format-message'
import { createReplyMetadata } from '../../agent/message-metadata'
import {
  filterValidMessages,
  sanitizeMessagesForToolset,
  stripReasoningParts,
} from '../../agent/message-validation'
import type { HandOff } from '../../agent/nudge-tools'
import type { AgentSession, SessionStore } from '../../agent/session-store'
import type { ToolPolicy } from '../../agent/tool-policy'
import type { SteerIntent } from '../../agent/turn-steering'
import type { ResolvedAgentConfig } from '../../agent/types'
import {
  AcpAgentPreparationError,
  AcpAgentRuntime,
  AcpAgentSessionBusyError,
  type AcpAgentStreamInput,
} from '../../lib/agents/acp/acp-agent-runtime'
import type { AcpAgentStore } from '../../lib/agents/storage/acp-agent-store'
import { DbAcpAgentStore } from '../../lib/agents/storage/acp-agent-store'
import { resolveLLMConfig } from '../../lib/clients/llm/config'
import {
  type ConversationStore,
  DbConversationStore,
  type SaveConversationInput,
} from '../../lib/conversations/conversation-store'
import { nameAfterTurn } from '../../lib/conversations/conversation-synopsis'
import { logger } from '../../lib/logger'
import { PhoneFiles } from '../../lib/phone-files'
import type { ConfirmCommand } from '../../tools/filesystem/bash'
import type { OpenFileInBrowser } from '../../tools/filesystem/open'
import type { KlavisService } from '../services/klavis'
import type {
  BrowserMcpModule,
  BrowserToolLease,
} from '../services/mcp/browser-mcp-module'
import type { ServerActivity } from '../services/server-activity'
import type {
  AcpChatRequest,
  BrowserContext,
  ChatRequest,
  HydratedChatRequest,
  HydratedSumoChatRequest,
} from '../types'
import { resolveBrowserContextPageIds } from '../utils/resolve-browser-context-page-ids'
import { shouldPersist } from './chat-persistence-mode'
import {
  describeMcpChange,
  describeModeChange,
  describeWorkspaceChange,
} from './chat-service.helpers'
import { type ConsentBroker, HANDOFF_TIMEOUT_MS } from './consent/broker'
import {
  type ConsentMode,
  decideMachine,
  type TaskScopeInput,
} from './consent/policy'
import { isSocialTool, SOCIAL_CONTEXT, socialRefusal } from './consent/social'
import {
  ConversationRunAlreadyActiveError,
  ConversationRunNotFoundError,
  type ConversationRunSnapshot,
  ConversationRuns,
  type ConversationTabGroupPresentation,
} from './conversation-runs'
import { liveServer } from './live-context'
import {
  closedReply,
  historyForRetry,
  lastTaskMessage,
  RESUME_TURN_PROMPT,
  STOPPED_TURN_NOTE,
  TurnCheckpoint,
  UNFINISHED_TURN_NOTE,
} from './turn-checkpoint'

export interface ChatServiceDeps {
  sessionStore: SessionStore
  klavis?: KlavisService
  browser: Browser
  /** startRunTabs: the desktop's only; a phone's service has none. */
  browserMcp: Pick<BrowserMcpModule, 'createLease'> &
    Partial<
      Pick<BrowserMcpModule, 'startRunTabs' | 'isRunWatched' | 'noteRunTab'>
    >
  sumoId?: string
  aiSdkDevtoolsEnabled?: boolean
  serverPort: number
  resourcesDir?: string | null
  activity?: ServerActivity
  acpAgentStore?: Pick<AcpAgentStore, 'get'>
  acpRuntime?: Pick<AcpAgentRuntime, 'stream' | 'close'>
  conversationStore?: ChatConversationStore
  conversationRuns?: ConversationRuns
  /** Sumo: steps that wait for the user's approval (consent/policy.ts). */
  consent?: ConsentBroker
  /** SumoLink: the paired phone whose chats this service runs. */
  deviceId?: string
  /** That phone's port for the PC folder's files (lib/phone-files.ts). */
  phoneFilesPort?: number
}

type ChatConversationStore = Pick<ConversationStore, 'get' | 'save'> &
  Partial<Pick<ConversationStore, 'setSynopsis' | 'list'>>

/** Sumo: which model answers, and where: another value means another agent. */
function modelKey(config: ResolvedAgentConfig): string {
  return JSON.stringify([
    config.provider,
    config.providerId,
    config.providerName,
    config.baseUrl,
    config.model,
    config.liveModel,
  ])
}

/**
 * A turn left with no reply (the user pressed Stop, or it failed before any
 * answer) gets its reply so far and a note before the next user message
 *. Without it the next message followed an unanswered
 * request, and the model went back and finished the one the user had stopped.
 */
export async function closeOpenTurn(session: AgentSession): Promise<void> {
  const open = session.openTurn
  session.openTurn = undefined
  const last = session.agent.messages.at(-1)
  if (!open || last?.role !== 'user' || last.id !== open.userMessageId) return
  const reply = await open.replySoFar().catch(() => undefined)
  const note = open.stopped() ? STOPPED_TURN_NOTE : UNFINISHED_TURN_NOTE
  session.agent.messages = [...session.agent.messages, closedReply(reply, note)]
}

export class ChatService {
  private acpAgentStore: Pick<AcpAgentStore, 'get'> | undefined
  private acpRuntime: Pick<AcpAgentRuntime, 'stream' | 'close'> | undefined
  private readonly acpMessages = new Map<string, UIMessage[]>()
  private readonly acpConversationAgents = new Map<string, string>()
  private readonly acpToolLeases = new Map<
    string,
    {
      agentId: string
      fingerprint: string
      lease: BrowserToolLease
      outputFileAccess: BrowserOutputFileAccess
    }
  >()
  private conversationStore: ChatConversationStore | undefined
  private readonly conversationRuns: ConversationRuns
  /** Sumo: conversations whose running turn takes mid-run messages. */
  private readonly steerable = new Map<string, string>()

  constructor(private deps: ChatServiceDeps) {
    this.acpAgentStore = deps.acpAgentStore
    this.acpRuntime = deps.acpRuntime
    this.conversationStore = deps.conversationStore
    this.conversationRuns =
      deps.conversationRuns ?? new ConversationRuns({ activity: deps.activity })
  }

  async processMessage(
    request: HydratedChatRequest,
    _requestAbortSignal: AbortSignal,
  ): Promise<Response> {
    // The run's pages keep working while hidden, and sites' permission prompts
    // (location, notifications, camera, mic) are denied, until it ends, Stop
    // included.
    const browser = this.deps.browser as Partial<Pick<Browser, 'startRun'>>
    const endRun =
      (await browser.startRun?.(request.workTab).catch(() => undefined)) ??
      (async () => undefined)
    try {
      const run = await this.conversationRuns.start({
        conversationId: request.conversationId,
        messages: [],
        panelTabIds: browserContextTabIds(request.browserContext),
        linkedTabIds: (request.browserContext?.selectedTabs ?? []).map(
          (tab) => tab.id,
        ),
        panelsVisible: !request.isScheduledTask,
        tabGroup: request.isScheduledTask
          ? undefined
          : conversationTabGroup(request),
        createStream: async (abortSignal, runId, updateMessages) => {
          // The run is installed; its tab group goes around the
          // tab it was sent from now, before the model's first step.
          this.deps.browserMcp.startRunTabs?.(request.conversationId)
          if (
            request.target.type === 'claude' ||
            request.target.type === 'codex' ||
            request.target.type === 'custom'
          ) {
            return await this.processAcpMessage(
              request as AcpChatRequest,
              abortSignal,
              updateMessages,
            )
          }

          return await this.processSumoMessage(
            request as HydratedSumoChatRequest,
            abortSignal,
            updateMessages,
            runId,
          )
        },
      })
      void run.finished.finally(() => {
        if (this.steerable.get(request.conversationId) === run.runId) {
          this.steerable.delete(request.conversationId)
        }
        return endRun()
      })
    } catch (error) {
      void endRun()
      if (error instanceof ConversationRunAlreadyActiveError) {
        // Sumo: never a dead end. The panel reads the code, sends the
        // message into the running turn (steer) and attaches to it.
        const running = this.conversationRuns.getSnapshot(
          request.conversationId,
        )
        return Response.json(
          {
            error: 'An agent turn is already running',
            code: 'turn_running',
            runId: running?.runId,
            steerable: this.steerable.has(request.conversationId),
          },
          { status: 409 },
        )
      }
      if (error instanceof ChatRequestError) return error.response
      throw error
    }

    return createUIMessageStreamResponse({
      stream: this.conversationRuns.subscribe(request.conversationId),
    })
  }

  async getRunSnapshot(
    conversationId: string,
  ): Promise<ConversationRunSnapshot | undefined> {
    return await this.conversationRuns.getPreparedSnapshot(conversationId)
  }

  subscribe(
    conversationId: string,
    runId?: string,
  ): ReadableStream<UIMessageChunk> | undefined {
    if (!this.conversationRuns.getSnapshot(conversationId)) return undefined
    return this.conversationRuns.subscribe(conversationId, runId)
  }

  restorePanels(conversationId: string, tabIds: readonly number[]): void {
    this.conversationRuns.restorePanels(conversationId, tabIds)
  }

  removePanelTab(tabId: number): void {
    this.conversationRuns.removePanelTab(tabId)
  }

  async stop(conversationId: string): Promise<boolean> {
    return await this.conversationRuns.stop(conversationId)
  }

  /**
   * Sumo: a message for the running turn. It joins the turn at the
   * next step. Undefined when no Sumo turn runs (the panel sends it as a
   * normal message then); an external agent (Claude Code, Codex) takes none.
   */
  steer(
    conversationId: string,
    note: { text: string; intent: SteerIntent },
  ): { runId: string; id: string } | undefined {
    if (!this.steerable.has(conversationId)) return undefined
    try {
      return this.conversationRuns.steer(conversationId, note)
    } catch (error) {
      if (error instanceof ConversationRunNotFoundError) return undefined
      throw error
    }
  }

  subscribePanelAssignments() {
    return this.conversationRuns.subscribePanelAssignments()
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: session changes and message persistence must share one ordered transaction
  private async processSumoMessage(
    request: HydratedSumoChatRequest,
    abortSignal: AbortSignal,
    updateMessages: (messages: UIMessage[]) => boolean,
    runId?: string,
  ): Promise<ReadableStream<UIMessageChunk>> {
    const { sessionStore } = this.deps

    const llmConfig = await resolveLLMConfig(request, this.deps.sumoId)

    let session = sessionStore.get(request.conversationId)

    // SumoServe and Strata: what the server holds now (live-context.ts).
    const live = await liveServer(llmConfig, request.contextWindowSize)
    const agentConfig: ResolvedAgentConfig = {
      conversationId: request.conversationId,
      provider: llmConfig.provider,
      providerId: llmConfig.providerId,
      providerName: request.providerName ?? llmConfig.provider,
      model:
        (llmConfig.provider === LLM_PROVIDERS.SUMO_LINK && live.model) ||
        llmConfig.model,
      liveModel: live.model,
      apiKey: llmConfig.apiKey,
      baseUrl: llmConfig.baseUrl,
      headers: llmConfig.headers,
      upstreamProvider: llmConfig.upstreamProvider,
      resourceName: llmConfig.resourceName,
      region: llmConfig.region,
      accessKeyId: llmConfig.accessKeyId,
      secretAccessKey: llmConfig.secretAccessKey,
      sessionToken: llmConfig.sessionToken,
      reasoningEffort: request.reasoningEffort,
      reasoningSummary: request.reasoningSummary,
      contextWindowSize: live.context,
      userSystemPrompt: request.userSystemPrompt,
      workingDir: request.userWorkingDir,
      supportsImages: request.supportsImages,
      supportsReasoning: request.supportsReasoning,
      chatMode: request.mode === 'chat',
      isScheduledTask: request.isScheduledTask,
      origin: request.origin,
      declinedApps: request.declinedApps,
      sumoId: this.deps.sumoId,
      maxSteps: request.maxSteps,
      llamaKeepAlive: request.llamaKeepAlive,
      llamaIdleMinutes: request.llamaIdleMinutes,
    }

    let isNewSession = false
    const contextChanges: string[] = []

    const mcpServerKey = this.buildMcpServerKey(request.browserContext)

    // Snapshot the inputs the cached session was built with, before any
    // rebuild. rebuildSession restamps these, so both change detection and the
    // notices below must read from this snapshot, not from the (possibly
    // rebuilt) session.
    const requestChatMode = agentConfig.chatMode ?? false
    const prior = session && {
      mcpServerKey: session.mcpServerKey,
      modelKey: session.modelKey,
      workingDir: session.workingDir,
      chatMode: session.chatMode,
    }

    const mcpChanged = !!prior && prior.mcpServerKey !== mcpServerKey
    const workspaceChanged =
      !!prior && prior.workingDir !== request.userWorkingDir
    const modeChanged = !!prior && prior.chatMode !== requestChatMode
    // Sumo: the chat goes on with the new model, and its prompt names it.
    const modelChanged = !!prior && prior.modelKey !== modelKey(agentConfig)

    // One rebuild reflects every change, because rebuildSession reads the
    // current agentConfig, mcpServerKey, and request. Switching to chat mode
    // drops the agent's record of tool calls it already made
    // (sanitizeMessagesForToolset removes parts the narrower toolset lacks) and
    // switching back does not restore them.
    if (
      session &&
      (mcpChanged || workspaceChanged || modeChanged || modelChanged)
    ) {
      logger.info('Rebuilding session for mid-conversation input changes', {
        conversationId: request.conversationId,
        mcpChanged,
        workspaceChanged,
        modeChanged,
        modelChanged,
      })
      session = await this.rebuildSession(
        session,
        request,
        agentConfig,
        mcpServerKey,
      )
    }

    // Emit one notice per change, reading pre-rebuild values from `prior`.
    // Independent of how many rebuilds ran (at most one), so a turn that
    // changes several inputs still tells the model about each of them.
    if (mcpChanged && prior) {
      contextChanges.push(describeMcpChange(prior.mcpServerKey, mcpServerKey))
    }
    if (workspaceChanged && prior) {
      contextChanges.push(
        describeWorkspaceChange(
          prior.workingDir,
          request.userWorkingDir,
          requestChatMode,
        ),
      )
    }
    if (modeChanged) {
      contextChanges.push(
        describeModeChange(requestChatMode, !!request.userWorkingDir),
      )
    }

    if (!session) {
      isNewSession = true
      let scheduledPageId: number | undefined
      let browserContext = await resolveBrowserContextPageIds(
        this.deps.browser,
        request.browserContext,
      )
      if (request.isScheduledTask) {
        try {
          scheduledPageId = await this.deps.browser.newPage('about:blank', {
            background: true,
          })
          let scheduledWindowId: number | undefined
          try {
            const scheduledPage = (await this.deps.browser.listPages()).find(
              (page) => page.pageId === scheduledPageId,
            )
            scheduledWindowId = scheduledPage?.windowId
            if (scheduledPage) {
              this.deps.browserMcp.noteRunTab?.(
                request.conversationId,
                scheduledPage.tabId,
              )
            }
          } catch (error) {
            logger.warn('Failed to look up scheduled page metadata', {
              conversationId: request.conversationId,
              pageId: scheduledPageId,
              error: error instanceof Error ? error.message : String(error),
            })
          }
          browserContext = {
            ...browserContext,
            windowId: scheduledWindowId,
            selectedTabs: undefined,
            tabs: undefined,
            activeTab: {
              id: scheduledPageId,
              pageId: scheduledPageId,
              url: 'about:blank',
              title: 'Scheduled Task',
            },
          }
          logger.info('Created background page for scheduled task', {
            conversationId: request.conversationId,
            pageId: scheduledPageId,
            windowId: scheduledWindowId,
          })
        } catch (error) {
          logger.warn(
            'Failed to create scheduled page, using default browser context',
            {
              error: error instanceof Error ? error.message : String(error),
            },
          )
        }
      }

      const outputFileAccess = createBrowserOutputFileAccess()
      const { agent, browserToolLease } = await this.createSumoAgent(
        agentConfig,
        browserContext,
        outputFileAccess,
      )
      session = {
        agent,
        browserToolLease,
        scheduledPageId,
        browserContext,
        mcpServerKey,
        modelKey: modelKey(agentConfig),
        workingDir: request.userWorkingDir,
        chatMode: requestChatMode,
        outputFileAccess,
      }
      sessionStore.set(request.conversationId, session)
    }

    if (isNewSession) {
      if (shouldPersist(request)) {
        const stored = await this.getConversationStore().get(
          request.conversationId,
        )
        // Only reuse a record this target owns; a conversationId shared with an
        // ACP agent must not bleed its history into the Sumo agent.
        if (stored?.messages.length && stored.targetType === 'sumo') {
          session.agent.messages = stored.messages
          logger.info('Hydrated conversation history from database', {
            conversationId: request.conversationId,
            messageCount: stored.messages.length,
          })
        }
      } else if (request.previousConversation?.length) {
        for (const msg of request.previousConversation) {
          if (!msg.content.trim()) continue
          session.agent.messages.push({
            id: crypto.randomUUID(),
            role: msg.role === 'assistant' ? 'assistant' : 'user',
            parts: [{ type: 'text', text: msg.content }],
          })
        }
        logger.info('Injected previous conversation history', {
          conversationId: request.conversationId,
          messageCount: request.previousConversation.length,
        })
      }
    }

    const messageContext = request.isScheduledTask
      ? (session.browserContext ?? request.browserContext)
      : request.browserContext
    // Scheduled tasks already have correct internal pageIds from browser.newPage();
    // resolving them again would pass those to resolveTabIds, which expects Chrome
    // tab IDs.
    const resolvedMessageContext = request.isScheduledTask
      ? messageContext
      : await resolveBrowserContextPageIds(this.deps.browser, messageContext)
    // The native MCP client survives across turns, while the active browser
    // window does not. Refresh server-owned context before activating this run
    // so request-scoped MCP servers use the current targeting defaults.
    session.browserContext = resolvedMessageContext
    session.browserToolLease.updateBrowserContext(resolvedMessageContext)
    await closeOpenTurn(session)
    // Sumo: Try again goes on from a turn that did work, and
    // runs a turn that did none once more, without a second copy of it.
    const retry = request.retry
      ? historyForRetry(session.agent.messages, request.message)
      : { messages: session.agent.messages, resume: false }
    session.agent.messages = retry.messages
    const resuming = retry.resume
    // Sumo: a new message is a new task; its scope comes from the user's own
    // words and the pages they are on, never from page text. Try again keeps
    // the task it goes on with. A server that restarted mid-run holds no task:
    // the resumed turn rebuilds it from the user's last message and the mode
    // they chose, so Auto never falls back to asking everything.
    const consent = this.deps.consent
    if (consent && (!resuming || !consent.hasTask(request.conversationId))) {
      consent.beginTask(
        request.conversationId,
        consentTaskInput(
          resuming ? lastTaskMessage(session.agent.messages) : request.message,
          resolvedMessageContext,
          request.isScheduledTask,
          request.consentMode,
        ),
      )
    }
    if (request.consentMode === 'social') contextChanges.push(SOCIAL_CONTEXT)
    const userContent = formatUserMessage(
      resuming ? RESUME_TURN_PROMPT : request.message,
      resolvedMessageContext,
      request.selectedText,
      request.selectedTextSource,
    )

    const contextPrefix =
      contextChanges.length > 0
        ? `${contextChanges.map((c) => `[Context: ${c}]`).join('\n')}\n\n`
        : ''

    // Persist the *raw* user text in session.agent.messages so it
    // round-trips clean to the client's useChat state and to any
    // future history reload. The wrapped form (browser context +
    // <selected_text> + <USER_QUERY>) is built as a transient prompt
    // copy below — the LLM sees it, the user-visible state never
    // does.
    const messagesBeforeTurn = [...session.agent.messages]
    session.agent.appendUserMessage(request.message)
    const promptUserText = contextPrefix + userContent
    const wrappedUserMessageId =
      session.agent.messages[session.agent.messages.length - 1]?.id
    // Every earlier user message goes back to the model exactly as it was sent
    // (see AgentSession.promptTexts): resending the raw text instead changed
    // the history at the previous turn, so each new message re-read that whole
    // turn (measured: 77,210 tokens, 104 s on a local model).
    session.promptTexts ??= new Map()
    if (wrappedUserMessageId) {
      session.promptTexts.set(wrappedUserMessageId, promptUserText)
    }
    const promptTexts = session.promptTexts
    const rawUserParts = new Map(
      session.agent.messages
        .filter((message) => message.role === 'user')
        .map((message) => [message.id, message.parts]),
    )

    // Strip reasoning from the request copy only. session.agent.messages keeps
    // reasoning so it still persists to SQLite and renders in the client history;
    // the model must not see replayed reasoning (see stripReasoningParts).
    const promptUiMessages: UIMessage[] = stripReasoningParts(
      filterValidMessages(session.agent.messages),
    ).map((message) => {
      const sentText =
        message.role === 'user' ? promptTexts.get(message.id) : undefined
      return sentText === undefined
        ? message
        : { ...message, parts: [{ type: 'text' as const, text: sentText }] }
    })

    // Publish canonical display history before model work can call loopback MCP
    // or a second panel hydrates this server-owned run.
    updateMessages(session.agent.messages)

    // Sumo: messages sent while this turn runs join it at its next
    // step (turn-steering.ts).
    if (runId) {
      const conversationId = request.conversationId
      this.steerable.set(conversationId, runId)
      session.agent.setSteeringSource?.(() =>
        this.conversationRuns.takeSteering(conversationId, runId),
      )
    }

    const replyMetadata = createReplyMetadata(() => session.agent.stepRound)
    // Sumo: the turn is saved while it runs, so a server that stops
    // mid-turn still leaves it in history (TurnCheckpoint).
    const checkpoint = shouldPersist(request)
      ? new TurnCheckpoint([...session.agent.messages], (messages) =>
          this.persistConversation({
            id: request.conversationId,
            messages,
            targetType: 'sumo',
            origin: request.origin,
          }),
        )
      : undefined
    session.openTurn = wrappedUserMessageId
      ? {
          userMessageId: wrappedUserMessageId,
          replySoFar: async () => await checkpoint?.replySoFar(),
          stopped: () => abortSignal.aborted,
        }
      : undefined
    try {
      const stream = await createAgentUIStream({
        agent: session.agent.toolLoopAgent,
        uiMessages: promptUiMessages,
        abortSignal,
        // Sumo: the step round, the context in use and the run's timings
        // and tokens (Nerd mode) ride on each reply.
        messageMetadata: ({ part }) => replyMetadata(part),
        // Without this the SDK substitutes its masking default, which discards
        // the status code, provider code, and message of every mid-stream
        // failure - including every rate limit and credit exhaustion.
        onError: (error: unknown) => {
          logger.error('Agent stream failed', {
            conversationId: request.conversationId,
            provider: agentConfig.provider,
            model: agentConfig.model,
            message: error instanceof Error ? error.message : String(error),
          })
          return toChatErrorText(error, { provider: agentConfig.provider })
        },
        onFinish: async ({ messages }: { messages: UIMessage[] }) => {
          // The SDK hands back the messages it was sent: every user message
          // in its sent form. Each goes back to its raw text for the panel and
          // the store, earlier turns as well as this one.
          const restored = messages.map((message) => {
            if (message.role !== 'user') return message
            if (message.id === wrappedUserMessageId) {
              return {
                ...message,
                parts: [{ type: 'text' as const, text: request.message }],
              }
            }
            const raw = rawUserParts.get(message.id)
            return raw ? { ...message, parts: raw } : message
          })
          session.agent.messages = withSteeringNotes(
            filterValidMessages(restored),
            session.agent.steeringNotes ?? [],
          )
          session.agent.setSteeringSource?.(undefined)
          updateMessages(session.agent.messages)

          // Only persist a turn that produced an assistant reply. A stream that
          // errored before any output leaves the history ending on the user
          // message; persisting that corrupts durable history, because the next
          // turn reloads it and appends another user message, and the provider
          // rejects back-to-back user messages.
          const turnCompleted =
            session.agent.messages[session.agent.messages.length - 1]?.role ===
            'assistant'
          // A turn with a reply is closed; one without stays open for the
          // next turn to close (closeOpenTurn).
          if (turnCompleted) session.openTurn = undefined
          const lastReply = session.agent.messages.at(-1)
          if (turnCompleted && abortSignal.aborted && lastReply) {
            // Stopped after some reply: it still says it was stopped.
            session.agent.messages = [
              ...session.agent.messages.slice(0, -1),
              closedReply(lastReply, STOPPED_TURN_NOTE),
            ]
            updateMessages(session.agent.messages)
          }

          logger.info('Agent execution complete', {
            conversationId: request.conversationId,
            totalMessages: session.agent.messages.length,
            turnCompleted,
          })

          // The last checkpoint lands before the turn's own save replaces it.
          // A turn with no reply keeps its checkpoint: the user's message and
          // the note that it did not finish.
          await checkpoint?.close()

          if (shouldPersist(request) && turnCompleted) {
            await this.persistConversation({
              id: request.conversationId,
              messages: session.agent.messages,
              targetType: 'sumo',
              origin: request.origin,
            })
          }
          // History's name for the chat, once, after its first turn; and
          // older chats with none yet, while the model is loaded.
          if (shouldPersist(request)) {
            const store = this.getConversationStore()
            if (store.setSynopsis && store.list) {
              const namer = {
                get: store.get.bind(store),
                setSynopsis: store.setSynopsis.bind(store),
                list: store.list.bind(store),
              }
              void nameAfterTurn(namer, request.conversationId, llmConfig)
            }
          }

          if (session.scheduledPageId) {
            const pageId = session.scheduledPageId
            session.scheduledPageId = undefined
            this.closeScheduledPage(pageId, request.conversationId)
          }
        },
      })

      return checkpoint ? checkpoint.observe(stream) : stream
    } catch (error) {
      session.agent.messages = messagesBeforeTurn
      updateMessages(messagesBeforeTurn)
      throw error
    }
  }

  async deleteSession(
    conversationId: string,
  ): Promise<{ deleted: boolean; sessionCount: number }> {
    const runDeleted = await this.conversationRuns.delete(conversationId)
    let acpDeleted = false
    const acpAgentId = this.acpConversationAgents.get(conversationId)
    if (acpAgentId) {
      await this.getAcpRuntime().close(acpAgentId, conversationId, {
        discardPersistentState: true,
      })
      this.acpConversationAgents.delete(conversationId)
      this.acpMessages.delete(`${acpAgentId}:${conversationId}`)
      this.acpToolLeases.get(conversationId)?.lease.revoke()
      this.acpToolLeases.delete(conversationId)
      acpDeleted = true
    }

    const session = this.deps.sessionStore.get(conversationId)
    if (session?.scheduledPageId) {
      const pageId = session.scheduledPageId
      session.scheduledPageId = undefined
      this.closeScheduledPage(pageId, conversationId)
    }
    const deleted = await this.deps.sessionStore.delete(conversationId)
    this.deps.consent?.endConversation(conversationId)
    return {
      deleted: deleted || acpDeleted || runDeleted,
      sessionCount: this.deps.sessionStore.count(),
    }
  }

  isAcpSession(conversationId: string): boolean {
    return this.acpConversationAgents.has(conversationId)
  }

  private async processAcpMessage(
    request: AcpChatRequest,
    abortSignal: AbortSignal,
    updateMessages: (messages: UIMessage[]) => boolean,
  ): Promise<ReadableStream<UIMessageChunk>> {
    const agent = await this.getAcpAgentStore().get(request.target.agentId)
    if (!agent) {
      throw new ChatRequestError(
        Response.json({ error: 'Unknown agent' }, { status: 404 }),
      )
    }
    if (agent.type !== request.target.type) {
      throw new ChatRequestError(
        Response.json({ error: 'Agent type mismatch' }, { status: 400 }),
      )
    }

    const browserContext = await resolveBrowserContextPageIds(
      this.deps.browser,
      request.browserContext,
    )
    const acpToolLease = this.getOrCreateAcpToolLease(
      agent.id,
      request,
      browserContext,
    )
    this.deps.consent?.beginTask(
      request.conversationId,
      consentTaskInput(
        request.message,
        browserContext,
        false,
        request.consentMode,
      ),
    )
    const userContent = formatUserMessage(
      request.message,
      browserContext,
      request.selectedText,
      request.selectedTextSource,
    )
    const promptText = request.userSystemPrompt?.trim()
      ? `${request.userSystemPrompt.trim()}\n\n${userContent}`
      : userContent
    const historyKey = `${agent.id}:${request.conversationId}`
    const history: UIMessage[] =
      this.acpMessages.get(historyKey) ??
      (await this.loadAcpDisplayHistory(agent.id, request))
    const priorHistoryLength = history.length
    const messageId = crypto.randomUUID()
    const files = (request.attachments ?? []).map((attachment) => ({
      type: 'file' as const,
      mediaType: attachment.mediaType,
      url: attachment.data.startsWith('data:')
        ? attachment.data
        : `data:${attachment.mediaType};base64,${attachment.data}`,
    }))
    const visibleUserMessage: UIMessage = {
      id: messageId,
      role: 'user',
      parts: [
        ...(request.message
          ? [{ type: 'text' as const, text: request.message }]
          : []),
        ...files,
      ],
    }
    history.push(visibleUserMessage)
    this.acpMessages.set(historyKey, history)
    this.acpConversationAgents.set(request.conversationId, agent.id)
    const promptMessages = history.map((message) =>
      message.id === messageId
        ? {
            ...message,
            parts: [{ type: 'text' as const, text: promptText }, ...files],
          }
        : message,
    )
    const streamInput: AcpAgentStreamInput = {
      agent: {
        ...agent,
        workingDirectory: request.userWorkingDir ?? agent.workingDirectory,
      },
      conversationId: request.conversationId,
      browserToolLeaseToken: acpToolLease.token,
      readOnly: request.mode === 'chat',
      messages: promptMessages,
      browserContext,
      abortSignal,
      onFinish: async ({ messages }) => {
        const existingIds = new Set(history.map((message) => message.id))
        history.push(
          ...messages.filter((message) => !existingIds.has(message.id)),
        )
        updateMessages(history)
        await this.persistConversation({
          id: request.conversationId,
          messages: history,
          targetType: agent.type,
          origin: request.origin,
          agentId: agent.id,
        })
      },
    }
    // The run already authorizes this conversation before ACP stream setup;
    // publish display history before the persistent process can call MCP.
    updateMessages(history)
    let stream: ReadableStream<UIMessageChunk>
    try {
      stream = await this.getAcpRuntime().stream(streamInput)
    } catch (error) {
      history.length = priorHistoryLength
      updateMessages(history)
      if (error instanceof AcpAgentSessionBusyError) {
        throw new ChatRequestError(
          Response.json(
            { error: 'An agent turn is already running' },
            { status: 409 },
          ),
        )
      }
      if (!(error instanceof AcpAgentPreparationError)) throw error
      stream = createUIMessageStream({
        execute({ writer }) {
          writer.write({ type: 'error', errorText: error.message })
        },
      })
    }
    return stream
  }

  private getAcpAgentStore(): Pick<AcpAgentStore, 'get'> {
    this.acpAgentStore ??= new DbAcpAgentStore()
    return this.acpAgentStore
  }

  private getAcpRuntime(): Pick<AcpAgentRuntime, 'stream' | 'close'> {
    this.acpRuntime ??= new AcpAgentRuntime({
      serverPort: this.deps.serverPort,
      resourcesDir: this.deps.resourcesDir,
    })
    return this.acpRuntime
  }

  private getConversationStore(): ChatConversationStore {
    this.conversationStore ??= new DbConversationStore()
    return this.conversationStore
  }

  private getOrCreateAcpToolLease(
    agentId: string,
    request: AcpChatRequest,
    browserContext: BrowserContext | undefined,
  ): BrowserToolLease {
    const readOnly = request.mode === 'chat'
    // Only the agent identity and the read-only flag require a new capability.
    // The browser context is refreshed in place instead: re-minting the token
    // on every context change restarts the ACP agent process, and a custom
    // agent re-opens its workspace window on each fresh connection.
    const fingerprint = JSON.stringify({ agentId, readOnly })
    const existing = this.acpToolLeases.get(request.conversationId)
    if (existing?.fingerprint === fingerprint) {
      existing.lease.updateBrowserContext(browserContext)
      return existing.lease
    }

    existing?.lease.revoke()
    const outputFileAccess =
      existing?.outputFileAccess ?? createBrowserOutputFileAccess()
    const lease = this.deps.browserMcp.createLease({
      conversationId: request.conversationId,
      readOnly,
      outputFileAccess,
      browserContext,
      source: 'acp',
    })
    this.acpToolLeases.set(request.conversationId, {
      agentId,
      fingerprint,
      lease,
      outputFileAccess,
    })
    return lease
  }

  // Best-effort: a persistence failure must not fail an already-streamed turn.
  private async persistConversation(
    input: SaveConversationInput,
  ): Promise<void> {
    try {
      // A phone's chats are its own.
      await this.getConversationStore().save(
        this.deps.deviceId ? { ...input, deviceId: this.deps.deviceId } : input,
      )
    } catch (error) {
      logger.warn('Failed to persist conversation history', {
        conversationId: input.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // ACP continuity lives in acpx; SQLite holds a display copy. On a cold turn
  // (e.g. after a restart) re-seed from that copy before falling back to the
  // client-supplied history.
  private async loadAcpDisplayHistory(
    agentId: string,
    request: AcpChatRequest,
  ): Promise<UIMessage[]> {
    try {
      const stored = await this.getConversationStore().get(
        request.conversationId,
      )
      // Only reuse the display copy when it belongs to this agent; the in-memory
      // key is agent-scoped, so a shared conversationId must not cross agents.
      if (stored?.messages.length && stored.agentId === agentId) {
        return stored.messages
      }
    } catch (error) {
      logger.warn('Failed to load ACP display history', {
        conversationId: request.conversationId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    return (request.previousConversation ?? []).map((message) => ({
      id: crypto.randomUUID(),
      role: message.role,
      parts: [{ type: 'text' as const, text: message.content }],
    }))
  }

  private closeScheduledPage(pageId: number, conversationId: string): void {
    this.deps.browser.closePage(pageId).catch((error) => {
      logger.warn('Failed to close scheduled page', {
        pageId,
        conversationId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }

  private async rebuildSession(
    session: AgentSession,
    request: ChatRequest,
    agentConfig: ResolvedAgentConfig,
    mcpServerKey: string,
  ): Promise<AgentSession> {
    const previousMessages = session.agent.messages
    // The old capability stops authorizing calls before the replacement agent
    // performs any asynchronous MCP cleanup.
    session.browserToolLease.revoke()
    this.deps.sessionStore.remove(request.conversationId)
    await session.agent.dispose()

    const browserContext = agentConfig.isScheduledTask
      ? (session.browserContext ??
        (await resolveBrowserContextPageIds(
          this.deps.browser,
          request.browserContext,
        )))
      : await resolveBrowserContextPageIds(
          this.deps.browser,
          request.browserContext,
        )
    const outputFileAccess =
      session.outputFileAccess ?? createBrowserOutputFileAccess()
    const { agent, browserToolLease } = await this.createSumoAgent(
      agentConfig,
      browserContext,
      outputFileAccess,
    )
    const newSession: AgentSession = {
      agent,
      browserToolLease,
      scheduledPageId: session.scheduledPageId,
      browserContext,
      mcpServerKey,
      modelKey: modelKey(agentConfig),
      workingDir: request.userWorkingDir,
      chatMode: agentConfig.chatMode ?? false,
      outputFileAccess,
    }
    newSession.agent.messages = sanitizeMessagesForToolset(
      previousMessages,
      agent.toolNames,
    )
    this.deps.sessionStore.set(request.conversationId, newSession)
    return newSession
  }

  /** Mints the capability before constructing the loopback MCP client. */
  private async createSumoAgent(
    agentConfig: ResolvedAgentConfig,
    browserContext: BrowserContext | undefined,
    outputFileAccess: BrowserOutputFileAccess,
  ): Promise<{ agent: AiSdkAgent; browserToolLease: BrowserToolLease }> {
    const browserToolLease = this.deps.browserMcp.createLease({
      conversationId: agentConfig.conversationId,
      readOnly: agentConfig.chatMode ?? false,
      outputFileAccess,
      browserContext,
      source: 'chat',
    })
    try {
      const agent = await AiSdkAgent.create({
        resolvedConfig: agentConfig,
        serverPort: this.deps.serverPort,
        browserToolLeaseToken: browserToolLease.token,
        browserContext,
        sumoId: this.deps.sumoId,
        aiSdkDevtoolsEnabled: this.deps.aiSdkDevtoolsEnabled,
        outputFileAccess,
        confirmCommand: this.confirmCommandFor(agentConfig.conversationId),
        openFile: this.openFileFor(agentConfig.conversationId, browserContext),
        onPhone: this.deps.deviceId !== undefined,
        handOff: this.handOffFor(agentConfig.conversationId),
        toolPolicy: this.toolPolicyFor(agentConfig.conversationId),
        seenLinks: this.deps.browser.session?.links,
      })
      return { agent, browserToolLease }
    } catch (error) {
      browserToolLease.revoke()
      throw error
    }
  }

  /** Sumo: Social media mode lets only a person's input through (consent/social.ts). */
  private toolPolicyFor(conversationId: string): ToolPolicy | undefined {
    const consent = this.deps.consent
    if (!consent) return undefined
    const social = () => consent.scope(conversationId).mode === 'social'
    return {
      offered: (name) => !social() || isSocialTool(name),
      refusal: (name, input) =>
        social() ? socialRefusal(name, input) : undefined,
    }
  }

  /**
   * Sumo: how filesystem_open shows a file. A phone's browser can't open a path
   * on the PC, so there the file comes over SumoLink; a phone app too old
   * to take it has no such tool.
   */
  private openFileFor(
    conversationId: string,
    browserContext: BrowserContext | undefined,
  ): OpenFileInBrowser | undefined {
    const { deviceId, phoneFilesPort } = this.deps
    if (deviceId === undefined) {
      return (path) =>
        this.openFileInBrowser(path, conversationId, browserContext)
    }
    if (phoneFilesPort === undefined) return undefined
    return async (path, folder) => {
      const url = await new PhoneFiles().url(
        deviceId,
        phoneFilesPort,
        folder,
        path,
      )
      const page = await this.deps.browser.newPage(url, { background: false })
      const name = basename(path)
      return `Opened ${name} in the phone's browser (page ${page}). Snapshot or screenshot page ${page} to check it works. End your answer with this link, so the user can open it again: [${name}](${url})`
    }
  }

  /**
   * Sumo: a working-folder file in a new tab, in front for a user who
   * is watching the run, in the chat's window (file:// URL; the tool checked it is inside the folder).
   */
  private async openFileInBrowser(
    absolutePath: string,
    conversationId: string,
    browserContext: BrowserContext | undefined,
  ): Promise<string> {
    const { browserMcp } = this.deps
    const isWatched = (await browserMcp.isRunWatched?.(conversationId)) ?? true
    const page = await this.deps.browser.newPage(
      pathToFileURL(absolutePath).href,
      {
        background: !isWatched,
        windowId: browserContext?.windowId,
        onCreated: (tabId) => browserMcp.noteRunTab?.(conversationId, tabId),
      },
    )
    return `Opened ${absolutePath} in a new tab (page ${page}). Snapshot or screenshot page ${page} to look at it.`
  }

  /** Sumo: every shell command waits for the user's OK. */
  private confirmCommandFor(conversationId: string): ConfirmCommand {
    return async (command, cwd, signal) => {
      const consent = this.deps.consent
      if (!consent) {
        return 'Shell commands are off: Sumo has no way to ask the user.'
      }
      return consent.settleText(
        conversationId,
        decideMachine(
          consent.scope(conversationId),
          'command',
          'Run a command on your computer',
          `${command}\n(in ${cwd})`,
          command,
        ),
        signal,
      )
    }
  }

  /**
   * Sumo: a login, CAPTCHA or code only the user can do. The chat panel shows
   * a card naming the tab (Show tab, Done, Stop); the run waits on it and
   * the same task goes on after Done. A scheduled run has no one to ask.
   */
  private handOffFor(conversationId: string): HandOff {
    return async ({ page, reason }, signal) => {
      const consent = this.deps.consent
      if (!consent || consent.scope(conversationId).unattended) {
        return `No one is at the computer for this run, so no one can do "${reason}". Stop here and report that the task needs it.`
      }
      const tab =
        page === undefined
          ? undefined
          : (await this.deps.browser.listPages().catch(() => [])).find(
              (info) => info.pageId === page,
            )
      const outcome = await consent.handOff(
        conversationId,
        {
          kind: 'handoff',
          title: reason,
          detail: tab
            ? `${tab.title || 'Untitled tab'}\n${tab.url}`
            : 'In the tab the assistant was using.',
          ...(tab && { tabId: tab.tabId }),
        },
        signal,
      )
      const where = page === undefined ? 'the page' : `page ${page}`
      if (outcome === 'done') {
        return `The user says it is done. Take a new snapshot of ${where} and continue the task.`
      }
      if (outcome === 'timeout') {
        return `No answer from the user in ${HANDOFF_TIMEOUT_MS / 60_000} minutes. Stop here and tell them the task needs: ${reason}.`
      }
      if (outcome === 'stopped') return 'Stopped by the user.'
      return `The user chose not to do "${reason}". Do not try another way around it; tell them what the task needed.`
    }
  }

  private buildMcpServerKey(browserContext?: BrowserContext): string {
    const managed = browserContext?.enabledMcpServers?.slice().sort() ?? []
    const custom =
      browserContext?.customMcpServers?.map((s) => s.url).sort() ?? []
    const klavisState =
      managed.length > 0
        ? `klavis:${this.deps.klavis?.getProxyStatus().state ?? 'disabled'}`
        : null
    return [klavisState, ...managed, ...custom].filter(Boolean).join(',')
  }
}

/** Carries an intentional HTTP result through the run's stream factory. */
class ChatRequestError extends Error {
  constructor(readonly response: Response) {
    super(`Chat request failed with status ${response.status}`)
    this.name = 'ChatRequestError'
  }
}

function browserContextTabIds(browserContext?: BrowserContext): number[] {
  // Selected/context tabs provide input, not ownership of their panels.
  return browserContext?.activeTab ? [browserContext.activeTab.id] : []
}

function conversationTabGroup(
  request: ChatRequest,
): ConversationTabGroupPresentation {
  const words = request.message.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const task = words.slice(0, 5).join('-').slice(0, 40) || 'task'
  const prefix = request.target.type
  const colorKey =
    request.target.type === 'sumo'
      ? 'sumo'
      : `${request.target.type}:${request.target.agentId}`
  return { title: `${prefix}/${task}`, colorKey }
}

/** The user's words and the pages they were on or attached. */
export function consentTaskInput(
  message: string,
  browserContext: BrowserContext | undefined,
  unattended = false,
  mode: ConsentMode = 'manual',
): TaskScopeInput {
  return {
    message,
    pageUrls: [
      browserContext?.activeTab?.url,
      ...(browserContext?.selectedTabs?.map((tab) => tab.url) ?? []),
    ],
    unattended,
    mode,
  }
}

/**
 * Sumo: the messages the user sent during a turn stay in its saved reply
 * as `data-steer` parts, so a reopened thread still shows them where they
 * went in. The model never reads data parts; it read the notes during the turn.
 */
export function withSteeringNotes(
  messages: UIMessage[],
  notes: readonly { id: string; text: string; intent: SteerIntent }[],
): UIMessage[] {
  const last = messages.at(-1)
  if (notes.length === 0 || last?.role !== 'assistant') return messages
  const have = new Set(
    last.parts.map((part) => ('id' in part ? part.id : undefined)),
  )
  const parts = notes
    .filter((note) => !have.has(note.id))
    .map(
      (note) =>
        ({
          type: 'data-steer',
          id: note.id,
          data: { text: note.text, intent: note.intent, status: 'delivered' },
        }) as UIMessage['parts'][number],
    )
  if (parts.length === 0) return messages
  return [
    ...messages.slice(0, -1),
    { ...last, parts: [...last.parts, ...parts] },
  ]
}
