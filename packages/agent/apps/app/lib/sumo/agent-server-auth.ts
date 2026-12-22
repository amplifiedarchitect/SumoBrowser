/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { LAUNCH_KEY_HEADER } from '@sumo/shared/constants/agent-server'
import { getSumoAdapter } from './adapter'
import { SUMO_PREFS } from './prefs'

export interface AgentServerAuth {
  port: number
  key: string
}

async function readAuthFromBrowser(): Promise<AgentServerAuth | null> {
  try {
    const adapter = getSumoAdapter()
    const [port, key] = await Promise.all([
      adapter.getPref(SUMO_PREFS.MCP_PORT),
      adapter.getPref(SUMO_PREFS.LAUNCH_KEY),
    ])
    if (typeof port?.value !== 'number' || typeof key?.value !== 'string') {
      return null
    }
    if (!/^[0-9a-f]{64}$/.test(key.value)) return null
    return { port: port.value, key: key.value }
  } catch {
    return null
  }
}

function requestUrl(input: RequestInfo | URL): URL | null {
  try {
    if (input instanceof URL) return input
    if (typeof input === 'string') return new URL(input)
    return new URL(input.url)
  } catch {
    return null
  }
}

/** The agent server's own address, exactly: never any other local port. */
function isAgentServer(url: URL, port: number): boolean {
  return (
    url.protocol === 'http:' &&
    (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
    Number(url.port) === port
  )
}

const CACHE_MS = 2000

/**
 * Wraps fetch in this context so every request to the agent server carries the
 * launch key: the chat stream, the typed RPC clients, health checks, all of
 * them, without each call site knowing. Requests anywhere else (another local
 * program, SumoLink's control port, the web) are left as they were.
 */
export function installAgentServerAuth(
  readAuth: () => Promise<AgentServerAuth | null> = readAuthFromBrowser,
  target: { fetch: typeof fetch } = globalThis,
): void {
  if ((target.fetch as { sumoAuth?: true }).sumoAuth) return
  const original = target.fetch.bind(target)
  let cached: { at: number; auth: Promise<AgentServerAuth | null> } | null =
    null
  const auth = () => {
    const now = Date.now()
    if (!cached || now - cached.at > CACHE_MS) {
      cached = { at: now, auth: readAuth() }
    }
    return cached.auth
  }
  const wrapped = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = requestUrl(input)
    if (url?.protocol !== 'http:') return original(input, init)
    const current = await auth()
    if (!current || !isAgentServer(url, current.port)) {
      return original(input, init)
    }
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    )
    headers.set(LAUNCH_KEY_HEADER, current.key)
    return original(input, { ...init, headers })
  }) as typeof fetch & { sumoAuth?: true }
  wrapped.sumoAuth = true
  target.fetch = wrapped
}
