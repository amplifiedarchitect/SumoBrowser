/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * The phone app and its agent talk over the agent's stdin and stderr, never a socket (SumoLink
 * rules: no listener on the phone). One JSON object per line:
 *
 *   app -> agent (stdin):   {"id":7,"method":"POST","path":"/agent/chat","body":"{...}"}
 *                           {"id":7,"cancel":true}             the app stopped reading answer 7
 *   agent -> app (stderr):  RS {"id":7,"status":200,"type":"text/event-stream"}
 *                           RS {"id":7,"data":"data: {...}\n\n"}   the body, as it comes
 *                           RS {"id":7,"end":true}
 *                           RS {"event":"tokens","provider":"github-copilot","tokens":{...}}
 *                           RS {"event":"ready"}
 *
 * RS is the record separator (0x1E): anything else on stderr (a warning, a crash) is log text, and
 * the app writes it to the agent's log. Stdout is the server's own log (pino writes it directly).
 * The app's end of the line is the app's own process, so its requests count as Sumo's own
 * (main.ts); an answer stops with the app (stdin's end) and the agent exits.
 */
import { createInterface } from 'node:readline'

const RS = '\u001e'

export interface BridgeRequest {
  id: number
  method: string
  path: string
  body?: string
}

type Handler = (
  request: BridgeRequest,
  signal: AbortSignal,
) => Promise<Response>

function send(message: Record<string, unknown>): void {
  process.stderr.write(`${RS}${JSON.stringify(message)}\n`)
}

export function sendEvent(
  event: string,
  fields: Record<string, unknown> = {},
): void {
  send({ event, ...fields })
}

async function answer(
  request: BridgeRequest,
  handler: Handler,
  controller: AbortController,
): Promise<void> {
  let response: Response
  try {
    response = await handler(request, controller.signal)
  } catch (error) {
    send({
      id: request.id,
      status: 500,
      type: 'application/json',
    })
    send({
      id: request.id,
      data: JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
      }),
    })
    send({ id: request.id, end: true })
    return
  }
  send({
    id: request.id,
    status: response.status,
    type: response.headers.get('content-type') ?? '',
    ...(response.headers.get('location') && {
      location: response.headers.get('location'),
    }),
  })
  if (response.body) {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    controller.signal.addEventListener('abort', () => {
      void reader.cancel().catch(() => undefined)
    })
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const text = decoder.decode(value, { stream: true })
        if (text) send({ id: request.id, data: text })
      }
      const rest = decoder.decode()
      if (rest) send({ id: request.id, data: rest })
    } catch {
      // Cancelled by the app, or the stream failed: the end below says it is over.
    }
  }
  send({ id: request.id, end: true })
}

/** Reads the app's requests until stdin ends, then calls onEnd. */
export function serveBridge(handler: Handler, onEnd: () => void): void {
  const running = new Map<number, AbortController>()
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  lines.on('line', (line) => {
    let message: Partial<BridgeRequest> & { cancel?: boolean }
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (typeof message.id !== 'number') return
    if (message.cancel) {
      running.get(message.id)?.abort()
      return
    }
    if (
      typeof message.method !== 'string' ||
      typeof message.path !== 'string'
    ) {
      return
    }
    const controller = new AbortController()
    const request = message as BridgeRequest
    running.set(request.id, controller)
    void answer(request, handler, controller).finally(() =>
      running.delete(request.id),
    )
  })
  lines.on('close', onEnd)
}
