/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { createHmac } from 'node:crypto'
import { type Context, Hono } from 'hono'
import { logger } from '../../lib/logger'
import {
  describeLinkAssistant,
  LinkCallSchema,
  linkAssistantModel,
  linkAssistantRow,
  linkCall,
} from '../services/link-assistant'
import type { ServerActivity } from '../services/server-activity'
import type { Env } from '../types'
import { SUMO_APP_ORIGIN } from '../utils/cors'
import { isLocalhostRequest } from '../utils/security'

/**
 * Sumo Link's proof that this server is the PC's Sumo. The link forwards a paired phone's chat, its id and its
 * browser's port only to a server that proves it holds the link's key: with
 * Sumo closed, any program (another Sumo too) could hold the agent port.
 *
 * - POST /sumo-link/key {key}: Sumo's own extension gives the key it got from
 *   the link's control API (lib/sumo/link-agent-target.ts). Kept in memory.
 * - GET /sumo-link/prove?nonce=<hex>: HMAC-SHA256 with the key over
 *   "sumo-link-agent-proof|<nonce>|<port>", the port this server listens on,
 *   so a program on a stale port that relays the question here fails.
 *
 * The other half: packages/link internal/link/agent.go (proveAgent).
 *
 * And this computer's assistant model for the computers linked to it
 * (services/link-assistant.ts), only through the link:
 *
 * - GET /sumo-link/config: what it runs on, or that there is none.
 * - POST /sumo-link/language-model: one model call, in the AI SDK's gateway
 *   protocol: JSON back, or server-sent events when the header asks for them.
 */
const PROOF_PREFIX = 'sumo-link-agent-proof|'
const KEY_RE = /^[0-9a-f]{64}$/
const NONCE_RE = /^[0-9a-f]{32}$/

/** The model server ticked for SumoLink, from the link. */
export const LINK_MODEL_HEADER = 'x-sumo-link-model'
/** How long a call may go unanswered before its stream opens without a word. */
const STREAM_OPEN_MS = 10_000
/** A silent stream says it is alive this often (a model being loaded). */
const STREAM_PING_MS = 15_000

const NO_ASSISTANT =
  'The other computer has no assistant set up. Add a provider there, and it works here by itself.'

/** Errors and binary data as JSON a linked computer can read back. */
function toWire(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (v instanceof Uint8Array) return Buffer.from(v).toString('base64')
    return v instanceof Error ? describeError(v) : v
  })
}

function describeError(error: unknown): {
  message: string
  statusCode?: number
} {
  const code = (error as { statusCode?: unknown } | null)?.statusCode
  return {
    message: error instanceof Error ? error.message : String(error),
    ...(typeof code === 'number' && { statusCode: code }),
  }
}

/**
 * The answer as server-sent events, kept alive while the model is silent.
 * |stop| ends the model's work when the asker is gone.
 */
function eventStream(
  answer: Promise<{ stream: ReadableStream<unknown> }>,
  onEnd: () => void,
  stop: () => void,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  let reader: ReadableStreamDefaultReader<unknown> | undefined
  let ping: ReturnType<typeof setInterval> | undefined
  let open = true
  const end = () => {
    open = false
    clearInterval(ping)
    onEnd()
  }
  return new ReadableStream({
    async start(controller) {
      const send = (text: string) => {
        if (open) controller.enqueue(encoder.encode(text))
      }
      ping = setInterval(() => send(': waiting\n\n'), STREAM_PING_MS)
      try {
        reader = (await answer).stream.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          send(`data: ${toWire(value)}\n\n`)
        }
      } catch (error) {
        send(
          `data: ${toWire({ type: 'error', error: describeError(error) })}\n\n`,
        )
      }
      if (open) controller.close()
      end()
    },
    cancel(reason) {
      end()
      stop()
      return reader?.cancel(reason)
    },
  })
}

export class SumoLinkKey {
  private key: string | null = null

  set(key: string): void {
    this.key = key
  }

  /** The answer to the link's question; null until the extension gave a key. */
  proof(nonce: string, port: number): string | null {
    if (!this.key) return null
    return createHmac('sha256', this.key)
      .update(`${PROOF_PREFIX}${nonce}|${port}`)
      .digest('hex')
  }
}

export function createSumoLinkRoutes(deps: {
  port: number
  key?: SumoLinkKey
  sumoId?: string
  activity?: Pick<ServerActivity, 'beginChatStream' | 'endChatStream'>
  /** Injectable for tests. */
  assistantRow?: typeof linkAssistantRow
  assistantModel?: typeof linkAssistantModel
}) {
  const key = deps.key ?? new SumoLinkKey()
  const assistantRow = deps.assistantRow ?? linkAssistantRow
  const assistantModel = deps.assistantModel ?? linkAssistantModel
  /** SumoLink relays a linked computer's call as Sumo's own extension. */
  const fromLink = (c: Context<Env>) =>
    isLocalhostRequest(c) && c.req.header('origin') === SUMO_APP_ORIGIN
  return new Hono<Env>()
    .post('/key', async (c) => {
      // Sumo's extension only: another local page or extension must not be
      // able to swap the key (a phone's chats would stop until it is fixed).
      if (
        !isLocalhostRequest(c) ||
        c.req.header('origin') !== SUMO_APP_ORIGIN
      ) {
        return c.json({ error: 'Forbidden' }, 403)
      }
      const body = (await c.req.json().catch(() => null)) as {
        key?: unknown
      } | null
      if (typeof body?.key !== 'string' || !KEY_RE.test(body.key)) {
        return c.json({ error: 'key must be 64 hex characters' }, 400)
      }
      key.set(body.key)
      return c.json({ ok: true })
    })
    .get('/prove', (c) => {
      if (!isLocalhostRequest(c)) return c.json({ error: 'Forbidden' }, 403)
      const nonce = c.req.query('nonce') ?? ''
      if (!NONCE_RE.test(nonce)) {
        return c.json({ error: 'nonce must be 32 hex characters' }, 400)
      }
      const proof = key.proof(nonce, deps.port)
      c.header('Cache-Control', 'no-store')
      if (!proof)
        return c.json({ error: 'SumoLink has not provided a key yet' }, 404)
      return c.json({ proof })
    })
    .get('/config', async (c) => {
      if (!fromLink(c)) return c.json({ error: 'Forbidden' }, 403)
      c.header('Cache-Control', 'no-store')
      const row = await assistantRow(c.req.header(LINK_MODEL_HEADER))
      return c.json(await describeLinkAssistant(row))
    })
    .post('/language-model', async (c) => {
      if (!fromLink(c)) return c.json({ error: 'Forbidden' }, 403)
      const body = LinkCallSchema.safeParse(
        await c.req.json().catch(() => null),
      )
      if (!body.success) {
        return c.json({ error: 'This is not a model call' }, 400)
      }
      const row = await assistantRow(c.req.header(LINK_MODEL_HEADER))
      if (!row) return c.json({ error: NO_ASSISTANT }, 422)
      const abort = new AbortController()
      c.req.raw.signal.addEventListener('abort', () => abort.abort())
      deps.activity?.beginChatStream()
      let ended = false
      const end = () => {
        if (!ended) deps.activity?.endChatStream()
        ended = true
      }
      const failed = (error: unknown) => {
        end()
        const { message, statusCode } = describeError(error)
        logger.warn('A linked computer got no answer from the model', {
          provider: row.type,
          error: message,
        })
        const status = statusCode && statusCode >= 400 ? statusCode : 502
        return c.json({ error: message }, status as 502)
      }
      try {
        const { model, config } = await assistantModel(row, deps.sumoId)
        const call = {
          ...linkCall(body.data, config),
          abortSignal: abort.signal,
        }
        if (c.req.header('ai-language-model-streaming') !== 'true') {
          const {
            request: _request,
            response,
            ...result
          } = await Promise.resolve(model.doGenerate(call))
          end()
          const { headers: _headers, body: _body, ...about } = response ?? {}
          return c.body(toWire({ ...result, response: about }), 200, {
            'Content-Type': 'application/json',
          })
        }
        const answer = Promise.resolve(model.doStream(call))
        // A refusal that comes at once keeps its status; a slow start (a model
        // being loaded) opens the stream.
        await Promise.race([
          answer,
          new Promise((resolve) => setTimeout(resolve, STREAM_OPEN_MS)),
        ])
        const stream = eventStream(answer, end, () => abort.abort())
        return c.body(stream, 200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
        })
      } catch (error) {
        return failed(error)
      }
    })
}
