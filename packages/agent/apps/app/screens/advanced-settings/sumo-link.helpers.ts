import type { LinkStatus } from '@/lib/sumo/link'

/** The card's anchor: #/settings/advanced?highlight=sumo-link */
export const SUMO_LINK_ANCHOR = 'sumo-link'

/**
 * The tray switch inside the card: #/settings/advanced?highlight=sumo-link-tray
 * (the browser's "Sumo keeps running in the tray" notice and tray menu link here).
 */
export const SUMO_LINK_TRAY_ANCHOR = 'sumo-link-tray'

/** Whether a ?highlight= value rings the SumoLink card. */
export function isLinkHighlight(highlight: string | null): boolean {
  return highlight === SUMO_LINK_ANCHOR || highlight === SUMO_LINK_TRAY_ANCHOR
}

/** Windows' own list of the apps that start with the computer. */
export const WINDOWS_STARTUP_APPS = 'ms-settings:startupapps'

/**
 * Whether Windows keeps Sumo's start off, which only the user can lift there.
 * The browser asks Windows when the setting changes, so a yes is asked again:
 * clearing it makes the browser ask, and it says yes again if it still is.
 */
export async function readStartBlocked(
  prefs: {
    get: () => Promise<unknown>
    clear: () => Promise<unknown>
  },
  answerMs = 1000,
): Promise<boolean> {
  if ((await prefs.get()) !== true) return false
  await prefs.clear()
  await new Promise((resolve) => setTimeout(resolve, answerMs))
  return (await prefs.get()) === true
}

/** Local model servers whose model a phone can use over SumoLink. */
export const LINK_PROVIDER_TYPES = [
  'llama-cpp',
  'strata',
  'sumo-run',
  'ollama',
  'lmstudio',
] as const

export function isLinkProvider(type: string): boolean {
  return (LINK_PROVIDER_TYPES as readonly string[]).includes(type)
}

/** The extension page that shows the SumoLink switch, ringed and in view. */
export function linkSettingsPath(): string {
  return `app.html#/settings/advanced?highlight=${SUMO_LINK_ANCHOR}`
}

/** The status line under the switch. */
export function describeLinkStatus(
  status: LinkStatus | undefined,
  running: boolean,
): { text: string; tone: 'ok' | 'wait' | 'error' } {
  if (!running || !status) return { text: 'Starting…', tone: 'wait' }
  if (status.tor_error) return { text: status.tor_error, tone: 'error' }
  if (status.bootstrap < 100)
    return { text: `Connecting to Tor… ${status.bootstrap}%`, tone: 'wait' }
  if (!status.onion)
    return { text: 'Ready. Pair a device to start.', tone: 'ok' }
  return status.reachable
    ? { text: 'Reachable', tone: 'ok' }
    : { text: 'Publishing the link address…', tone: 'wait' }
}

/** Two URLs name the same server (the helper stores its own spelling). */
export function sameTarget(a: string, b: string): boolean {
  const norm = (u: string) => {
    try {
      const x = new URL(u.trim())
      const host = x.hostname === 'localhost' ? '127.0.0.1' : x.hostname
      return `${x.protocol}//${host}:${x.port}${x.pathname.replace(/\/+$/, '')}`
    } catch {
      return u.trim().replace(/\/+$/, '')
    }
  }
  return a !== '' && b !== '' && norm(a) === norm(b)
}

/** Whole minutes and seconds until an ISO time (the QR's expiry). */
export function timeLeft(iso: string, now: number): string {
  const ms = Date.parse(iso) - now
  if (!Number.isFinite(ms) || ms <= 0) return 'expired'
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
