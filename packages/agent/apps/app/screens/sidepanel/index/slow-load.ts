import type { LlamaKeepAlive } from '@sumo/shared/schemas/llm'
import type { UIMessage } from 'ai'
import { useEffect, useState } from 'react'

/**
 * Sumo: the tip shows when a follow-up message has waited this long for the
 * model's first output. A cold local model (e.g. Qwen4-35B-A3B) loads in
 * ~22 s, then reads the whole chat again (~740 tokens/s), so a cold start
 * after a chat of 20k tokens waits ~50 s; a warm follow-up, which reuses the
 * cached prompt, answers in under 10 s.
 */
export const SLOW_LOAD_TIP_AFTER_MS = 30_000

function hasOutput(part: UIMessage['parts'][number]): boolean {
  if (part.type === 'text') return part.text.length > 0
  return (
    part.type === 'reasoning' ||
    part.type === 'dynamic-tool' ||
    part.type.startsWith('tool-')
  )
}

/**
 * The id of the user's message that is waiting for the model's first output,
 * on a chat that already had a reply (a cold start, not a first question);
 * null when nothing waits.
 */
export function waitingMessageId(
  messages: readonly UIMessage[],
  isStreaming: boolean,
): string | null {
  if (!isStreaming) return null
  let lastUser = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') {
      lastUser = i
      break
    }
  }
  if (lastUser < 0) return null
  const hadReply = messages
    .slice(0, lastUser)
    .some((message) => message.role === 'assistant')
  if (!hadReply) return null
  const answered = messages
    .slice(lastUser + 1)
    .some(
      (message) =>
        message.role === 'assistant' && message.parts.some(hasOutput),
    )
  return answered ? null : (messages[lastUser]?.id ?? null)
}

/**
 * Sumo: the tip shows only when Keep Warm is Per turn, the one
 * choice that unloads the model between messages; Session and Always loaded
 * keep it loaded, so a wait there is not a reload. Only for a model that
 * follows Keep Warm (llama.cpp, Strata).
 */
export function slowLoadTipApplies(
  keepWarmModel: boolean,
  keepAlive: LlamaKeepAlive,
): boolean {
  return keepWarmModel && keepAlive === 'turn'
}

/** True from SLOW_LOAD_TIP_AFTER_MS of waiting until that turn ends. */
export function useSlowLoadTip(
  messages: readonly UIMessage[],
  isStreaming: boolean,
  applies: boolean,
): boolean {
  const waiting = applies ? waitingMessageId(messages, isStreaming) : null
  const [shownFor, setShownFor] = useState<string | null>(null)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setShownFor(waiting), SLOW_LOAD_TIP_AFTER_MS)
    return () => clearTimeout(timer)
  }, [waiting])
  return (
    isStreaming && shownFor !== null && messages.some((m) => m.id === shownFor)
  )
}
