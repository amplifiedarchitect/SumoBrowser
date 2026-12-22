/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { generateText, type LanguageModel } from 'ai'
import { createLLMProvider } from '../clients/llm/provider'
import type { ResolvedLLMConfig } from '../clients/llm/types'
import { logger } from '../logger'
import {
  type ConversationStore,
  extractFirstUserText,
} from './conversation-store'

/**
 * History names a chat by a synopsis of its first message. The chat's own model writes it once,
 * after the first turn ends, so it never slows the run.
 */
const SYSTEM = `You name chats in a history list.
Write a short title, 3 to 7 words, saying what the user's request is about: the task and its subject, as a person would label it (for example "Cheapest diatomaceous earth per pound" or "Compare 27-inch 4K monitors").
Reply with the title only: no quotes, no ending period, no other words.`

const MAX_TITLE_CHARS = 80
const SYNOPSIS_TIMEOUT_MS = 60_000

/** The title from the model's answer: one line, no quotes or end mark. */
export function cleanSynopsis(text: string): string {
  const line =
    text
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .split('\n')
      .map((part) => part.trim())
      .find(Boolean) ?? ''
  const bare = line
    .replace(/^(?:title|name)\s*:\s*/i, '')
    .replace(/^["'“”‘’*`]+|["'“”‘’*`]+$/g, '')
    .replace(/[.!]+$/, '')
    .trim()
  if (bare.length <= MAX_TITLE_CHARS) return bare
  const cut = bare.slice(0, MAX_TITLE_CHARS)
  return `${cut.slice(0, cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : MAX_TITLE_CHARS)}…`
}

const naming = new Set<string>()

/** Older chats named after each turn, while the model is loaded anyway. */
const OLDER_PER_TURN = 5

/**
 * Writes the chat's synopsis when it has none. Best effort: a model that is
 * down or slow leaves the first message as the name.
 */
export async function nameConversation(
  store: Pick<ConversationStore, 'get' | 'setSynopsis'>,
  conversationId: string,
  llmConfig: ResolvedLLMConfig,
  model: (config: ResolvedLLMConfig) => LanguageModel = createLLMProvider,
): Promise<void> {
  if (naming.has(conversationId)) return
  naming.add(conversationId)
  try {
    const conversation = await store.get(conversationId)
    if (!conversation || conversation.synopsis) return
    const first = extractFirstUserText(conversation.messages, 2000)
    if (!first) return
    const { text } = await generateText({
      model: model(llmConfig),
      system: SYSTEM,
      messages: [{ role: 'user', content: first }],
      maxOutputTokens: 2048,
      abortSignal: AbortSignal.timeout(SYNOPSIS_TIMEOUT_MS),
    })
    const synopsis = cleanSynopsis(text)
    if (synopsis) await store.setSynopsis(conversationId, synopsis)
  } catch (error) {
    logger.warn('Could not name the conversation', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    naming.delete(conversationId)
  }
}

/**
 * After a turn, while the chat's model is loaded: names this chat, then up to
 * OLDER_PER_TURN older chats that have none yet (those saved before synopses existed), so
 * every row in History gets a synopsis. The model is never loaded just for this.
 */
export async function nameAfterTurn(
  store: Pick<ConversationStore, 'get' | 'setSynopsis' | 'list'>,
  conversationId: string,
  llmConfig: ResolvedLLMConfig,
  model: (config: ResolvedLLMConfig) => LanguageModel = createLLMProvider,
): Promise<void> {
  await nameConversation(store, conversationId, llmConfig, model)
  let older: { id: string }[] = []
  try {
    older = (await store.list())
      .filter((c) => !c.synopsis && c.title && c.id !== conversationId)
      .slice(0, OLDER_PER_TURN)
  } catch {
    return
  }
  for (const conversation of older) {
    await nameConversation(store, conversation.id, llmConfig, model)
  }
}
