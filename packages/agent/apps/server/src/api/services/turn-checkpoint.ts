/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { readUIMessageStream, type UIMessage, type UIMessageChunk } from 'ai'

/** The last line of a saved turn that never finished. The finished turn's save replaces it. */
export const UNFINISHED_TURN_NOTE =
  '(This turn did not finish: the assistant stopped before its answer. Send a message to continue.)'

/**
 * The last line of a turn the user stopped (after Stop,
 * the next message was read as a second request after an unanswered one, and
 * the model went back and finished the stopped one). It says not to resume.
 */
export const STOPPED_TURN_NOTE =
  '(Stopped by the user before it finished. Do not resume it unless the user asks.)'

/**
 * Sumo: a turn is saved while it runs, so a server that stops mid-turn
 * keeps it: when it starts (the user's message and the note) and after every
 * step (the reply so far and the note). Each
 * save ends on an assistant message, so a later turn can load it; the
 * finished turn's own save, after close(), replaces it.
 */
export class TurnCheckpoint {
  private readonly chunks: UIMessageChunk[] = []
  private chain: Promise<void> = Promise.resolve()
  private closed = false

  constructor(
    private readonly base: UIMessage[],
    private readonly save: (messages: UIMessage[]) => Promise<void>,
  ) {
    // Always written, even if the turn ends at once: a turn with no reply
    // keeps this one.
    this.chain = save([...base, unfinishedReply(undefined)]).catch(
      () => undefined,
    )
  }

  /** Passes the turn's stream through, saving the reply so far at each step's end. */
  observe(
    stream: ReadableStream<UIMessageChunk>,
  ): ReadableStream<UIMessageChunk> {
    return stream.pipeThrough(
      new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform: (chunk, controller) => {
          controller.enqueue(chunk)
          if (this.closed) return
          this.chunks.push(chunk)
          if (chunk.type !== 'finish-step') return
          const sofar = [...this.chunks]
          this.enqueue(async () => {
            const reply = await assembleReply(sofar)
            return reply ? [...this.base, unfinishedReply(reply)] : undefined
          })
        },
      }),
    )
  }

  /** The assistant message the turn's chunks so far describe, if any. */
  async replySoFar(): Promise<UIMessage | undefined> {
    return await assembleReply([...this.chunks])
  }

  /**
   * Stops saving: a checkpoint not started yet is skipped, one in progress
   * is awaited, so the turn's own save lands last.
   */
  async close(): Promise<void> {
    this.closed = true
    await this.chain
  }

  private enqueue(build: () => Promise<UIMessage[] | undefined>): void {
    this.chain = this.chain
      .then(async () => {
        if (this.closed) return
        const messages = await build()
        if (messages) await this.save(messages)
      })
      .catch(() => undefined)
  }
}

/** The assistant message the chunks so far describe. */
async function assembleReply(
  chunks: UIMessageChunk[],
): Promise<UIMessage | undefined> {
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
  let reply: UIMessage | undefined
  try {
    for await (const message of readUIMessageStream({ stream })) {
      reply = message
    }
  } catch {
    return undefined
  }
  return reply
}

/** The reply so far, ending on the unfinished-turn note. */
function unfinishedReply(reply: UIMessage | undefined): UIMessage {
  return closedReply(reply, UNFINISHED_TURN_NOTE)
}

/**
 * A reply that ends on a note (unfinished, or stopped by the user). Tool calls
 * still waiting for a result are left out: a history must be one a model accepts.
 */
export function closedReply(
  reply: UIMessage | undefined,
  note: string,
): UIMessage {
  const parts = (reply?.parts ?? []).filter((part) => {
    const state = (part as { state?: unknown }).state
    if (typeof state !== 'string') return true
    return !state.startsWith('input-') && !state.startsWith('approval-')
  })
  return {
    id: reply?.id ?? crypto.randomUUID(),
    role: 'assistant',
    ...(reply?.metadata !== undefined && { metadata: reply.metadata }),
    parts: [...parts, { type: 'text', text: note }],
  }
}

/**
 * Sumo: what the model reads when the user presses Try again on
 * a turn that did part of its work. The finished steps stay in history above
 * it, so the turn goes on from the last one instead of starting over.
 */
export const RESUME_TURN_PROMPT =
  '[Sumo: Try again] Continue the unfinished turn above from where it stopped. The tool calls above already ran and their results are real: do not repeat them, and do not download, write or edit again what is already done. Check the last result, then do the next step that is still missing. If the last step failed, try it once more or take another way to the same result.'

/** What the panel shows for that message. */
export const RESUME_TURN_TEXT = 'Continue from where it stopped.'

// A user message kept in the form the model was sent (agent/format-message.ts).
const SENT_FORM = /<USER_QUERY>\n([\s\S]*)\n<\/USER_QUERY>\s*$/

/**
 * The user's own words of the task a resumed turn goes on with: the last user
 * message that is not a resume. A server that restarted mid-run rebuilds the
 * task's consent scope (its Auto, Manual or Social mode included) from it.
 */
export function lastTaskMessage(messages: UIMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role !== 'user') continue
    const raw = message.parts
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join('')
    const text = (SENT_FORM.exec(raw)?.[1] ?? raw).trim()
    if (text && text !== RESUME_TURN_PROMPT && text !== RESUME_TURN_TEXT) {
      return text
    }
  }
  return ''
}

const NOTES = new Set([UNFINISHED_TURN_NOTE, STOPPED_TURN_NOTE])

/** True when a reply did any work: a tool call that ran, or words beyond the note. */
export function replyHasWork(reply: UIMessage | undefined): boolean {
  if (reply?.role !== 'assistant') return false
  return reply.parts.some((part) => {
    if (part.type === 'text') {
      const text = part.text.trim()
      return text.length > 0 && !NOTES.has(text)
    }
    const state = (part as { state?: unknown }).state
    return state === 'output-available' || state === 'output-error'
  })
}

/**
 * Sumo: history for Try again. A failed turn that did no work is taken
 * out (its request and its empty reply), so the request runs once more
 * without a second copy of it. A turn that did work stays: the retry goes on
 * from it (RESUME_TURN_PROMPT).
 */
export function historyForRetry(
  messages: UIMessage[],
  requestText: string,
): { messages: UIMessage[]; resume: boolean } {
  const last = messages.at(-1)
  const before = messages.at(-2)
  if (last?.role !== 'assistant') return { messages, resume: false }
  if (replyHasWork(last)) return { messages, resume: true }
  const beforeText =
    before?.role === 'user'
      ? before.parts
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('')
      : undefined
  if (beforeText !== undefined && beforeText.trim() === requestText.trim()) {
    return { messages: messages.slice(0, -2), resume: false }
  }
  return { messages, resume: false }
}
