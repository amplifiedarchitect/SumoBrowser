import { devToolsMiddleware } from '@ai-sdk/devtools'
import type {
  LanguageModelV4,
  LanguageModelV4Middleware,
} from '@ai-sdk/provider'
import type { SeenLinks } from '@sumo/browser-core/core/seen-links'
import {
  type BrowserOutputFileAccess,
  createBrowserOutputFileAccess,
} from '@sumo/browser-mcp/output-file'
import { AGENT_LIMITS } from '@sumo/shared/constants/limits'
import type { BrowserContext } from '@sumo/shared/schemas/browser-context'
import { LLM_PROVIDERS, type LLMProvider } from '@sumo/shared/schemas/llm'
import {
  type LanguageModel,
  type ModelMessage,
  stepCountIs,
  ToolLoopAgent,
  type ToolSet,
  type UIMessage,
  wrapLanguageModel,
} from 'ai'
import { logger } from '../lib/logger'
import { isKlavisEnabled } from '../lib/sumo-flags'
import type { ConfirmCommand } from '../tools/filesystem/bash'
import { buildFilesystemToolSet } from '../tools/filesystem/build-toolset'
import type { OpenFileInBrowser } from '../tools/filesystem/open'
import { createReadTool } from '../tools/filesystem/read'
import { createAnswerLinksMiddleware } from './answer-links'
import { createCompactionPrepareStep, type StepWithUsage } from './compaction'
import {
  buildInternalBrowserMcpSpec,
  buildMcpServerSpecs,
  createMcpClients,
} from './mcp-builder'
import {
  getMessageNormalizationOptions,
  normalizeMessagesForModel,
  stripReasoningFromModelMessages,
} from './message-normalization'
import { buildNudgeToolSet, type HandOff } from './nudge-tools'
import { buildSystemPrompt } from './prompt'
import {
  createLanguageModel,
  serializesReasoningContent,
} from './provider-factory'
import { buildAgentReasoningConfig } from './reasoning-config'
import { namesRelativePoints, withRelativePoints } from './relative-points'
import {
  buildViewScreenshotTool,
  type KeptScreenshot,
  keepNewestScreenshot,
} from './screenshot-history'
import {
  createStepRounds,
  type StepCalls,
  type StepRounds,
} from './step-rounds'
import { createToolCallNormalizationMiddleware } from './tool-call-normalization-middleware'
import { gateTools, offeredTools, type ToolPolicy } from './tool-policy'
import {
  createTurnSteering,
  type SteerNote,
  type TurnSteering,
} from './turn-steering'
import type { ResolvedAgentConfig } from './types'

/**
 * Sumo: local OpenAI-compatible backends that may run llama-server without
 * `--jinja` and so return tool calls as text. Cloud providers emit native
 * tool calls and are never wrapped.
 */
export const TEXT_TOOL_CALL_PROVIDERS: ReadonlySet<LLMProvider> = new Set([
  LLM_PROVIDERS.LLAMA_CPP,
  LLM_PROVIDERS.STRATA,
  LLM_PROVIDERS.SUMO_RUN,
  LLM_PROVIDERS.OLLAMA,
  LLM_PROVIDERS.LMSTUDIO,
  LLM_PROVIDERS.OPENAI_COMPATIBLE,
])

/** Sumo: request-driven step budget, clamped to [1, MAX_TURNS]. */
export function clampMaxSteps(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested)) {
    return AGENT_LIMITS.MAX_TURNS
  }
  return Math.max(1, Math.min(AGENT_LIMITS.MAX_TURNS, Math.floor(requested)))
}

export interface AiSdkAgentConfig {
  resolvedConfig: ResolvedAgentConfig
  serverPort: number
  browserToolLeaseToken: string
  browserContext?: BrowserContext
  sumoId?: string
  aiSdkDevtoolsEnabled?: boolean
  outputFileAccess?: BrowserOutputFileAccess
  /** Sumo: the user's OK for each shell command (consent/policy.ts). */
  confirmCommand?: ConfirmCommand
  /** Sumo: opens a working-folder file in a browser tab. */
  openFile?: OpenFileInBrowser
  /** Sumo: the chat is on a paired phone; the folder is on the PC. */
  onPhone?: boolean
  /** Sumo: the run waits while the user does a login or CAPTCHA (consent/broker.ts). */
  handOff?: HandOff
  /** Sumo: the tools the user's switch allows now (Social media mode). */
  toolPolicy?: ToolPolicy
  /** The links of the pages this chat's browser showed, for the ones in its answers. */
  seenLinks?: SeenLinks
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function summarizeToolInput(input: unknown): Record<string, unknown> {
  if (!isRecord(input)) {
    return { inputType: typeof input }
  }
  const summary: Record<string, unknown> = {
    argKeys: Object.keys(input).sort(),
  }
  if (typeof input.server_name === 'string') {
    summary.serverName = input.server_name
  }
  if (typeof input.path === 'string') {
    summary.path = input.path
  }
  if (typeof input.page === 'number') {
    summary.page = input.page
  }
  if (typeof input.action === 'string') {
    summary.action = input.action
  }
  return summary
}

function toolResultIsError(result: unknown): boolean {
  return isRecord(result) && result.isError === true
}

function summarizeToolResultError(
  result: unknown,
): Record<string, unknown> | undefined {
  if (!isRecord(result) || !Array.isArray(result.content)) {
    return undefined
  }
  const textBlocks = result.content
    .filter(
      (item): item is { type: 'text'; text: string } =>
        typeof item === 'object' &&
        item !== null &&
        'type' in item &&
        item.type === 'text' &&
        'text' in item &&
        typeof item.text === 'string',
    )
    .map((item) => item.text)
  const text = textBlocks.join('\n')
  return {
    contentCount: result.content.length,
    textBlockCount: textBlocks.length,
    textLength: text.length,
    lineCount: text.length ? text.split('\n').length : 0,
  }
}

/** Builds filesystem tools for model-backed sessions, with scoped readback outside full workspace mode. */
export function buildAgentFilesystemToolSet(
  resolvedConfig: ResolvedAgentConfig,
  options: {
    outputFileAccess?: BrowserOutputFileAccess
    confirmCommand?: ConfirmCommand
    openFile?: OpenFileInBrowser
  } = {},
): ToolSet {
  if (resolvedConfig.chatMode || !resolvedConfig.workingDir) {
    return {
      filesystem_read: createReadTool(undefined, {
        allowedOutputPaths: options.outputFileAccess?.paths,
      }),
    }
  }
  return buildFilesystemToolSet(resolvedConfig.workingDir, {
    confirmCommand: options.confirmCommand,
    openFile: options.openFile,
  })
}

export class AiSdkAgent {
  private constructor(
    private _agent: ToolLoopAgent,
    private _messages: UIMessage[],
    private _mcpClients: Array<{ close(): Promise<void> }>,
    private conversationId: string,
    private _toolNames: Set<string>,
    private _stepRounds?: StepRounds,
    private _steering?: TurnSteering,
  ) {}

  /**
   * Sumo: where the running turn takes the messages the user sends
   * during it (turn-steering.ts). The chat service sets it per turn.
   */
  setSteeringSource(source: (() => SteerNote[]) | undefined): void {
    this._steering?.setSource(source)
  }

  /** The mid-run messages the running (or last) turn took. */
  get steeringNotes(): readonly SteerNote[] {
    return this._steering?.notes ?? []
  }

  /** Sumo: the round the running turn is in, and of how many (step-rounds.ts). */
  get stepRound(): { round: number; maxRounds: number } | undefined {
    return this._stepRounds
      ? { round: this._stepRounds.round, maxRounds: this._stepRounds.maxRounds }
      : undefined
  }

  /** Tool names registered on this agent — used to sanitize messages during session rebuilds. */
  get toolNames(): Set<string> {
    return this._toolNames
  }

  static async create(config: AiSdkAgentConfig): Promise<AiSdkAgent> {
    const contextWindow =
      config.resolvedConfig.contextWindowSize ??
      AGENT_LIMITS.DEFAULT_CONTEXT_WINDOW

    const { model: rawModel } = await createLanguageModel(config.resolvedConfig)
    const isV4Model =
      typeof rawModel === 'object' &&
      rawModel !== null &&
      'specificationVersion' in rawModel &&
      rawModel.specificationVersion === 'v4'

    const middleware: LanguageModelV4Middleware[] = []
    // The first entry is the outermost wrapper, so the agent loop sees the
    // synthesized native tool calls.
    if (config.seenLinks) {
      middleware.push(createAnswerLinksMiddleware(config.seenLinks))
    }
    if (TEXT_TOOL_CALL_PROVIDERS.has(config.resolvedConfig.provider)) {
      middleware.push(createToolCallNormalizationMiddleware())
    }
    if (config.aiSdkDevtoolsEnabled) {
      middleware.push(devToolsMiddleware() as LanguageModelV4Middleware)
      logger.info('AI SDK DevTools middleware enabled', {
        conversationId: config.resolvedConfig.conversationId,
        provider: config.resolvedConfig.provider,
        model: config.resolvedConfig.model,
      })
    }
    let model = rawModel
    if (isV4Model && middleware.length > 0) {
      model = wrapLanguageModel({
        model: rawModel as LanguageModelV4,
        middleware,
      })
    }

    const outputFileAccess =
      config.outputFileAccess ?? createBrowserOutputFileAccess()

    const connectedMcpClients: Array<{ close(): Promise<void> }> = []
    let clientsTransferred = false
    try {
      // Sumo tools and managed connectors use the same required loopback
      // MCP path as ACP/external clients. This keeps guards, effects, metrics,
      // and generated-output grants behind one server-owned seam.
      const internalSpec = buildInternalBrowserMcpSpec({
        serverPort: config.serverPort,
        leaseToken: config.browserToolLeaseToken,
        readOnly: config.resolvedConfig.chatMode ?? false,
      })
      const internalMcp = await createMcpClients([internalSpec])
      connectedMcpClients.push(...internalMcp.clients)
      const reservedInternalToolNames = new Set(Object.keys(internalMcp.tools))

      const customSpecs = await buildMcpServerSpecs({
        browserContext: config.browserContext,
      })
      const customMcp = await createMcpClients(customSpecs)
      connectedMcpClients.push(...customMcp.clients)
      const rawExternalMcpTools = withoutReservedInternalToolNames(
        customMcp.tools,
        reservedInternalToolNames,
      )

      // Custom MCP servers remain outside BrowserMcpModule, so their metrics
      // stay at this adapter boundary. Managed connectors arrive through the
      // internal MCP client and are already instrumented server-side.
      const externalMcpTools: ToolSet = {}
      for (const [name, t] of Object.entries(rawExternalMcpTools)) {
        const originalExecute = t.execute
        externalMcpTools[name] = {
          ...t,
          execute: originalExecute
            ? async (
                ...args: Parameters<NonNullable<typeof originalExecute>>
              ) => {
                const startTime = performance.now()
                const logBase = {
                  toolName: name,
                  source: 'chat',
                  conversationId: config.resolvedConfig.conversationId,
                  provider: config.resolvedConfig.provider,
                }
                logger.debug('External MCP chat tool started', {
                  ...logBase,
                  args: summarizeToolInput(args[0]),
                })
                try {
                  const result = await originalExecute(...args)
                  const durationMs = Math.round(performance.now() - startTime)
                  const isError = toolResultIsError(result)
                  logger.debug('External MCP chat tool completed', {
                    ...logBase,
                    durationMs,
                    isError,
                  })
                  if (isError) {
                    logger.info('External MCP chat tool returned error', {
                      ...logBase,
                      durationMs,
                      errorSummary: summarizeToolResultError(result),
                    })
                  }
                  return result
                } catch (error) {
                  const errorText =
                    error instanceof Error ? error.message : String(error)
                  const durationMs = Math.round(performance.now() - startTime)
                  logger.info('External MCP chat tool threw', {
                    ...logBase,
                    durationMs,
                    error: errorText,
                  })
                  throw error
                }
              }
            : undefined,
        }
      }

      const filesystemTools = buildAgentFilesystemToolSet(
        config.resolvedConfig,
        {
          outputFileAccess,
          confirmCommand: config.confirmCommand,
          openFile: config.openFile,
        },
      )
      const workspaceDirForPrompt =
        !config.resolvedConfig.chatMode && 'filesystem_write' in filesystemTools
          ? config.resolvedConfig.workingDir
          : undefined
      // Sumo: every screenshot of this chat, by number, for the life of the
      // session; only the newest goes to the model (screenshot-history.ts).
      const keptScreenshots = new Map<number, KeptScreenshot>()
      const browserTools = namesRelativePoints(config.resolvedConfig.model)
        ? await withRelativePoints(internalMcp.tools)
        : internalMcp.tools
      const tools = gateTools(
        {
          ...browserTools,
          ...externalMcpTools,
          ...filesystemTools,
          ...buildNudgeToolSet({ handOff: config.handOff }),
          ...('screenshot' in internalMcp.tools
            ? buildViewScreenshotTool(() => keptScreenshots)
            : {}),
        },
        config.toolPolicy,
      )

      if (
        config.resolvedConfig.isScheduledTask ||
        config.resolvedConfig.chatMode
      ) {
        delete tools.suggest_schedule
        delete tools.suggest_app_connection
      }
      // Sumo: with managed connectors off there is no app to suggest connecting.
      const appConnectionsEnabled = isKlavisEnabled()
      if (!appConnectionsEnabled) {
        delete tools.suggest_app_connection
      }

      // Build system prompt with optional section exclusions
      const excludeSections: string[] = []
      if (
        config.resolvedConfig.isScheduledTask ||
        config.resolvedConfig.chatMode
      ) {
        excludeSections.push('nudges')
      }
      if (!appConnectionsEnabled) {
        excludeSections.push('external-integrations')
      }
      const instructions = buildSystemPrompt({
        userSystemPrompt: config.resolvedConfig.userSystemPrompt,
        model: config.resolvedConfig.liveModel ?? config.resolvedConfig.model,
        providerName: config.resolvedConfig.providerName,
        exclude: excludeSections,
        isScheduledTask: config.resolvedConfig.isScheduledTask,
        scheduledTaskPageId: config.browserContext?.activeTab?.pageId,
        workspaceDir: workspaceDirForPrompt,
        onPhone: config.onPhone,
        opensFiles: config.openFile !== undefined,
        chatMode: config.resolvedConfig.chatMode,
        connectedApps: config.browserContext?.enabledMcpServers,
        declinedApps: config.resolvedConfig.declinedApps,
        origin: config.resolvedConfig.origin,
        generatedOutputReadAvailable: 'filesystem_read' in filesystemTools,
      })

      // Configure compaction for context window management
      const compactionPrepareStep = createCompactionPrepareStep({
        contextWindow,
      })
      const normalizationOptions = getMessageNormalizationOptions(
        config.resolvedConfig,
      )
      const stripReplayedReasoning = serializesReasoningContent(
        config.resolvedConfig.provider,
      )
      // Sumo: a task that runs out of steps gets another round (step-rounds.ts).
      const stepRounds = createStepRounds({
        roundSteps: clampMaxSteps(config.resolvedConfig.maxSteps),
        maxRounds: AGENT_LIMITS.MAX_ROUNDS,
      })
      const steering = createTurnSteering()
      const prepareStep = async (options: {
        messages: ModelMessage[]
        steps: ReadonlyArray<StepWithUsage & StepCalls>
        model: LanguageModel
        runtimeContext: unknown
      }) => {
        const screenshots = keepNewestScreenshot(
          steering.prepare(
            stepRounds.prepare(options.messages, options.steps),
            options.steps,
          ),
          keptScreenshots,
        )
        let messages = normalizeMessagesForModel(
          screenshots.messages,
          normalizationOptions,
        )
        if (stripReplayedReasoning) {
          messages = stripReasoningFromModelMessages(messages)
        }
        const prepared = await compactionPrepareStep({ ...options, messages })
        const activeTools = offeredTools(tools, config.toolPolicy)
        return activeTools ? { ...prepared, activeTools } : prepared
      }

      const agent = new ToolLoopAgent({
        model,
        instructions,
        tools,
        stopWhen: [stepCountIs(stepRounds.totalSteps)],
        prepareStep,
        ...buildAgentReasoningConfig(config.resolvedConfig),
      })

      logger.info('Agent session created (v2)', {
        conversationId: config.resolvedConfig.conversationId,
        provider: config.resolvedConfig.provider,
        model: config.resolvedConfig.model,
        toolCount: Object.keys(tools).length,
      })

      const result = new AiSdkAgent(
        agent,
        [],
        connectedMcpClients,
        config.resolvedConfig.conversationId,
        new Set(Object.keys(tools)),
        stepRounds,
        steering,
      )
      clientsTransferred = true
      return result
    } finally {
      // Before the AiSdkAgent is returned, this factory owns every connected
      // transport. Close them if prompt/tool construction fails midway.
      if (!clientsTransferred) {
        await Promise.allSettled(
          connectedMcpClients.map((client) => client.close()),
        )
      }
    }
  }

  get toolLoopAgent(): ToolLoopAgent {
    return this._agent
  }

  get messages(): UIMessage[] {
    return this._messages
  }

  set messages(msgs: UIMessage[]) {
    this._messages = msgs
  }

  appendUserMessage(content: string): void {
    this._messages.push({
      id: crypto.randomUUID(),
      role: 'user',
      parts: [{ type: 'text', text: content }],
    })
  }

  async dispose(): Promise<void> {
    for (const client of this._mcpClients) {
      await client.close().catch(() => {})
    }
    logger.info('Agent disposed', { conversationId: this.conversationId })
  }
}

function withoutReservedInternalToolNames(
  tools: ToolSet,
  reservedNames: Set<string>,
): ToolSet {
  const result: ToolSet = {}
  const skipped: string[] = []
  for (const [name, value] of Object.entries(tools)) {
    if (reservedNames.has(name)) {
      skipped.push(name)
      continue
    }
    result[name] = value
  }
  if (skipped.length > 0) {
    logger.warn('External MCP tools skipped due to Sumo tool name collision', {
      toolNames: skipped,
    })
  }
  return result
}

export { formatUserMessage } from './format-message'
