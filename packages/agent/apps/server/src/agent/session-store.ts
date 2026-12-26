import type { BrowserOutputFileAccess } from '@sumo/browser-mcp/output-file'
import type { BrowserContext } from '@sumo/shared/schemas/browser-context'
import type { UIMessage } from 'ai'
import type { BrowserToolLease } from '../api/services/mcp/browser-mcp-module'
import { logger } from '../lib/logger'
import type { AiSdkAgent } from './ai-sdk-agent'

export interface AgentSession {
  agent: AiSdkAgent
  /** Revoked with the session so the token cannot open another MCP transport. */
  browserToolLease: BrowserToolLease
  scheduledPageId?: number
  /** Latest resolved browser context used by the conversation's tool lease. */
  browserContext?: BrowserContext
  /** MCP server names used when the session was created, for change detection. */
  mcpServerKey?: string
  /** Sumo: provider and model the session was built with (modelKey), for change detection. */
  modelKey: string
  /** Workspace directory when the session was created, for change detection. */
  workingDir?: string
  /**
   * Read-only chat mode when the session was created, for change detection.
   *
   * Required, unlike the other change-detection fields: it is never
   * legitimately absent, and an unstamped session would compare
   * `undefined !== false` and fake a mode change, rebuilding and announcing a
   * switch that never happened. Keeping it required makes the compiler enforce
   * the stamp at every construction site.
   */
  chatMode: boolean
  /** Browser-generated output paths returned during this conversation. */
  outputFileAccess?: BrowserOutputFileAccess
  /**
   * The exact text the model saw for each user message (browser context and
   * <USER_QUERY> wrapping), by message id. Later turns resend it unchanged, so
   * the history stays byte-identical and the model server's prompt cache
   * covers every earlier turn (a changed message re-reads the history after it).
   */
  promptTexts?: Map<string, string>
  /**
   * The turn in progress. A turn the user stopped never reaches the stream's
   * onFinish, so its user message is left with no reply; the next turn closes
   * it first (see closeOpenTurn in chat-service).
   */
  openTurn?: OpenTurn
}

export interface OpenTurn {
  userMessageId: string
  /** The reply so far, when the turn kept a checkpoint. */
  replySoFar: () => Promise<UIMessage | undefined>
  /** Whether the turn was stopped (its abort signal fired). */
  stopped: () => boolean
}

export class SessionStore {
  private sessions = new Map<string, AgentSession>()

  get(conversationId: string): AgentSession | undefined {
    return this.sessions.get(conversationId)
  }

  set(conversationId: string, session: AgentSession): void {
    this.sessions.set(conversationId, session)
    logger.info('Session added to store', {
      conversationId,
      totalSessions: this.sessions.size,
    })
  }

  has(conversationId: string): boolean {
    return this.sessions.has(conversationId)
  }

  remove(conversationId: string): boolean {
    const existed = this.sessions.delete(conversationId)
    if (existed) {
      logger.info('Session removed from store (without dispose)', {
        conversationId,
        remainingSessions: this.sessions.size,
      })
    }
    return existed
  }

  async delete(conversationId: string): Promise<boolean> {
    const session = this.sessions.get(conversationId)
    if (!session) return false

    // Revoke and detach before asynchronous client cleanup so a slow MCP close
    // cannot leave an otherwise-deleted capability usable.
    session.browserToolLease.revoke()
    this.sessions.delete(conversationId)
    await session.agent.dispose()
    logger.info('Session deleted', {
      conversationId,
      remainingSessions: this.sessions.size,
    })
    return true
  }

  count(): number {
    return this.sessions.size
  }
}
