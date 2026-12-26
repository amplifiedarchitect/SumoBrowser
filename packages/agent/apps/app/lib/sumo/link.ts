import { getSumoAdapter } from './adapter'
import { SUMO_PREFS } from './prefs'

/** SumoLink's control API (sumo-link.exe, localhost). */
export interface LinkStatus {
  running: boolean
  version: string
  /** tor's bootstrap, 0-100 */
  bootstrap: number
  /** "" until the first pairing */
  onion: string
  /** the onion's descriptor is published: phones can reach the PC */
  reachable: boolean
  devices: number
  ai_target: string
  /** the agent server the phone's assistant reaches ("" until this browser sets it) */
  agent_target?: string
  /**
   * The agent server there proved it holds the link's key just now (Link
   * security review); false: give it the key again (it restarted).
   */
  agent_proven?: boolean
  tor_error?: string
  sync: 'off' | 'no-chain' | 'on'
  /** linked to another computer by its code: this one pairs no devices then */
  linked?: boolean
}

/** GET /control/linked: this computer linked to another one. */
export interface LinkLinked {
  linked: boolean
  reachable: boolean
  tor_progress: number
  error?: string
  /** this computer's sync goes to the other one's chain */
  sync: boolean
  /**
   * Sync with the other computer: "asking" (not delivered yet), "asked" (the
   * person there has not approved it), "on", or none.
   */
  sync_state?: 'asking' | 'asked' | 'on'
  sync_error?: string
  /** the other computer's assistant model, on this computer only */
  ai_url?: string
}

export interface LinkDevice {
  id: string
  name: string
  created: string
  last_seen: string
  /** none from an older helper */
  kind?: 'phone' | 'computer'
  /** a computer's sync: it asked for it, or it was approved here */
  sync?: 'asked' | 'approved'
}

export interface LinkPairing {
  /** the QR text: one-time keys only */
  payload: string
  expires: string
}

/** The control port and token the browser publishes while sumo-link runs; null while it doesn't. */
export async function getLinkControl(): Promise<{
  port: number
  token: string
} | null> {
  const adapter = getSumoAdapter()
  const [port, token] = await Promise.all([
    adapter.getPref(SUMO_PREFS.LINK_CONTROL_PORT),
    adapter.getPref(SUMO_PREFS.LINK_CONTROL_TOKEN),
  ])
  const p = typeof port?.value === 'number' ? port.value : 0
  const t = typeof token?.value === 'string' ? token.value : ''
  return p > 0 && t ? { port: p, token: t } : null
}

/** Calls /control/<path>; throws with the helper's error text. */
export async function linkControl<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const control = await getLinkControl()
  if (!control) throw new Error('SumoLink is not running')
  const res = await fetch(`http://127.0.0.1:${control.port}/control/${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${control.token}`,
      ...(init.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok)
    throw new Error(data.error ?? `SumoLink returned error ${res.status}`)
  return data
}
