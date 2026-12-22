/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { UIMessage } from 'ai'
import { desc, eq, isNull } from 'drizzle-orm'
import { getDb, type SumoDatabase } from '../db'
import { type ConversationRow, conversations } from '../db/schema'
import { logger } from '../logger'

export type ConversationTargetType = 'sumo' | 'claude' | 'codex' | 'custom'

/** Row metadata without the message blob, for cheap history listing. */
export interface ConversationSummary {
  id: string
  /**
   * What History calls the chat: the synopsis once it is written, the
   * first message until then.
   */
  title: string
  /** The model's name for the chat; absent until it is written. */
  synopsis?: string
  lastUserMessage?: string
  /** SumoLink: the paired phone the chat came from; absent on the desktop. */
  deviceId?: string
  origin?: string
  targetType: ConversationTargetType
  agentId?: string
  lastMessagedAt: number
  createdAt: number
  updatedAt: number
}

export interface ConversationDetail extends ConversationSummary {
  messages: UIMessage[]
}

export interface SaveConversationInput {
  id: string
  messages: UIMessage[]
  targetType: ConversationTargetType
  origin?: string
  agentId?: string
  /** SumoLink: the paired phone the chat came from. Kept once set. */
  deviceId?: string
  /** Preserve an original timestamp when importing legacy conversations. */
  lastMessagedAt?: number
}

export interface ConversationListFilter {
  /** Only this phone's chats. */
  deviceId?: string
}

export interface ConversationStore {
  list(filter?: ConversationListFilter): Promise<ConversationSummary[]>
  get(id: string): Promise<ConversationDetail | null>
  save(input: SaveConversationInput): Promise<ConversationSummary>
  /**
   * Insert only when the conversation is absent; returns null if a row already
   * exists. Used for legacy import so a newer server row is never overwritten.
   */
  insertIfAbsent(
    input: SaveConversationInput,
  ): Promise<ConversationSummary | null>
  delete(id: string): Promise<boolean>
  /** Names the chat; false when it is gone. */
  setSynopsis(id: string, synopsis: string): Promise<boolean>
}

const SUMMARY_COLUMNS = {
  id: conversations.id,
  lastUserMessage: conversations.lastUserMessage,
  firstUserMessage: conversations.firstUserMessage,
  synopsis: conversations.synopsis,
  deviceId: conversations.deviceId,
  origin: conversations.origin,
  targetType: conversations.targetType,
  agentId: conversations.agentId,
  lastMessagedAt: conversations.lastMessagedAt,
  createdAt: conversations.createdAt,
  updatedAt: conversations.updatedAt,
} as const

const MAX_SNIPPET_CHARS = 200

export class DbConversationStore implements ConversationStore {
  private readonly injectedDb?: SumoDatabase
  private writeQueue: Promise<unknown> = Promise.resolve()
  private olderRowsNamed = false

  constructor(options: { db?: SumoDatabase } = {}) {
    this.injectedDb = options.db
  }

  // Resolve the shared handle lazily: routes (and this store) are constructed at
  // registration time, which can precede initializeDb().
  private get db(): SumoDatabase {
    return this.injectedDb ?? getDb()
  }

  async list(
    filter: ConversationListFilter = {},
  ): Promise<ConversationSummary[]> {
    await this.nameOlderRows()
    const query = this.db.select(SUMMARY_COLUMNS).from(conversations)
    return (
      filter.deviceId
        ? query.where(eq(conversations.deviceId, filter.deviceId))
        : query
    )
      .orderBy(desc(conversations.lastMessagedAt))
      .all()
      .map(toSummary)
  }

  async setSynopsis(id: string, synopsis: string): Promise<boolean> {
    return this.withWriteLock(async () => {
      const existing = this.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, id))
        .get()
      if (!existing) return false
      this.db
        .update(conversations)
        .set({ synopsis })
        .where(eq(conversations.id, id))
        .run()
      return true
    })
  }

  // Older rows kept only the last message: their first is read
  // from the stored messages once, so History names them by it too.
  private async nameOlderRows(): Promise<void> {
    if (this.olderRowsNamed) return
    await this.withWriteLock(async () => {
      const rows = this.db
        .select({ id: conversations.id, messages: conversations.messages })
        .from(conversations)
        .where(isNull(conversations.firstUserMessage))
        .all()
      for (const row of rows) {
        this.db
          .update(conversations)
          .set({
            firstUserMessage:
              extractFirstUserText(row.messages.map(asTyped)) ?? '',
          })
          .where(eq(conversations.id, row.id))
          .run()
      }
    })
    this.olderRowsNamed = true
  }

  async get(id: string): Promise<ConversationDetail | null> {
    const row =
      this.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, id))
        .get() ?? null
    return row ? toDetail(row) : null
  }

  async save(input: SaveConversationInput): Promise<ConversationSummary> {
    return this.withWriteLock(async () => this.upsert(input, input.messages))
  }

  async insertIfAbsent(
    input: SaveConversationInput,
  ): Promise<ConversationSummary | null> {
    return this.withWriteLock(async () => {
      const existing = this.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, input.id))
        .get()
      if (existing) return null
      return this.upsert(input, input.messages)
    })
  }

  async delete(id: string): Promise<boolean> {
    return this.withWriteLock(async () => {
      const existing = this.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, id))
        .get()
      if (!existing) return false
      this.db.delete(conversations).where(eq(conversations.id, id)).run()
      logger.info('Conversation deleted', { conversationId: id })
      return true
    })
  }

  private upsert(
    input: SaveConversationInput,
    messages: UIMessage[],
  ): ConversationSummary {
    const now = Date.now()
    const existing = this.db
      .select({
        createdAt: conversations.createdAt,
        synopsis: conversations.synopsis,
        deviceId: conversations.deviceId,
      })
      .from(conversations)
      .where(eq(conversations.id, input.id))
      .get()
    const row: ConversationRow = {
      id: input.id,
      messages,
      lastUserMessage: extractLastUserText(messages) ?? null,
      firstUserMessage: extractFirstUserText(messages.map(asTyped)) ?? '',
      synopsis: existing?.synopsis ?? null,
      deviceId: input.deviceId ?? existing?.deviceId ?? null,
      origin: input.origin ?? null,
      targetType: input.targetType,
      agentId: input.agentId ?? null,
      lastMessagedAt: input.lastMessagedAt ?? now,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    this.db
      .insert(conversations)
      .values(row)
      .onConflictDoUpdate({
        target: conversations.id,
        set: {
          messages: row.messages,
          lastUserMessage: row.lastUserMessage,
          firstUserMessage: row.firstUserMessage,
          deviceId: row.deviceId,
          origin: row.origin,
          targetType: row.targetType,
          agentId: row.agentId,
          lastMessagedAt: row.lastMessagedAt,
          updatedAt: row.updatedAt,
        },
      })
      .run()
    return toSummary(row)
  }

  private withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(fn, fn)
    this.writeQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}

type SummaryFields = Omit<ConversationRow, 'messages'>

function toSummary(row: SummaryFields): ConversationSummary {
  return {
    id: row.id,
    title: row.synopsis || row.firstUserMessage || row.lastUserMessage || '',
    synopsis: row.synopsis ?? undefined,
    lastUserMessage: row.lastUserMessage ?? undefined,
    deviceId: row.deviceId ?? undefined,
    origin: row.origin ?? undefined,
    targetType: row.targetType,
    agentId: row.agentId ?? undefined,
    lastMessagedAt: row.lastMessagedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function toDetail(row: ConversationRow): ConversationDetail {
  return { ...toSummary(row), messages: row.messages.map(asTyped) }
}

// Older rows hold each earlier user message in the form the model was
// sent: the browser context, then <USER_QUERY>, the text and
// </USER_QUERY> (agent/format-message.ts). Read back, it is the text again.
const SENT_FORM = /<USER_QUERY>\n([\s\S]*)\n<\/USER_QUERY>\s*$/

function asTyped(message: UIMessage): UIMessage {
  if (message.role !== 'user') return message
  let changed = false
  const parts = message.parts.map((part) => {
    if (part.type !== 'text') return part
    const typed = SENT_FORM.exec(part.text)?.[1]
    if (typed === undefined) return part
    changed = true
    return { ...part, text: typed }
  })
  return changed ? { ...message, parts } : message
}

/** The chat's first request, on one line: its name until the synopsis lands. */
export function extractFirstUserText(
  messages: UIMessage[],
  maxChars = MAX_SNIPPET_CHARS,
): string | undefined {
  for (const message of messages) {
    if (message.role !== 'user') continue
    const text = message.parts
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) return text.slice(0, maxChars)
  }
  return undefined
}

function extractLastUserText(messages: UIMessage[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.role !== 'user') continue
    const text = message.parts
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join(' ')
      .trim()
    if (text) return text.slice(0, MAX_SNIPPET_CHARS)
  }
  return undefined
}
