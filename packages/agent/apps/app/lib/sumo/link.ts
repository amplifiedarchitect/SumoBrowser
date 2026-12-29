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
/** One computer that this one is linked to. */
export interface LinkedComputer {
  id: number
  /** "" until the user gives it one */
  name: string
  state: 'connected' | 'connecting' | 'unreachable'
  /** the one computer that this one can sync with */
  can_sync: boolean
  /** its assistant model, on this computer only */
  ai_url?: string
  /** from an older helper, which links to one and keeps no name */
  is_only?: boolean
}

/** The name it goes by here. */
export function linkedName(computer: Pick<LinkedComputer, 'id' | 'name'>) {
  return (
    computer.name || (computer.id ? `SumoLink ${computer.id + 1}` : 'SumoLink')
  )
}

export interface LinkLinked {
  linked: boolean
  computers?: LinkedComputer[]
  /** of the first computer, as error and ai_url: a helper that knows one gives only these */
  reachable: boolean
  tor_progress: number
  error?: string
  /** this computer's sync goes to the chain of the one it can sync with */
  sync: boolean
  /**
   * Sync with that computer: "asking" (not delivered yet), "asked" (the
   * person there has not approved it), "on", or none.
   */
  sync_state?: 'asking' | 'asked' | 'on'
  sync_error?: string
  /** the other computer's assistant model, on this computer only */
  ai_url?: string
}

export function linkedComputers(
  linked: LinkLinked | null | undefined,
): LinkedComputer[] {
  if (!linked?.linked) return []
  return (
    linked.computers ?? [
      {
        id: 0,
        name: '',
        state: linked.reachable ? 'connected' : 'connecting',
        can_sync: true,
        ai_url: linked.ai_url,
        is_only: true,
      },
    ]
  )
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
