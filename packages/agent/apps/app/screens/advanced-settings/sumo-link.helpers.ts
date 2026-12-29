import type { LinkDevice, LinkedComputer, LinkStatus } from '@/lib/sumo/link'
import type { LinkAssistant } from '@/modules/llm-providers/link-provider'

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

/** What the person must do before the other computer's assistant answers here. */
const ASSISTANT_NOTES: Partial<Record<LinkAssistant['state'], string>> = {
  none: 'the other computer has no assistant set up. Add a provider there',
  closed: 'Sumo is closed on the other computer. Open it there',
  old: "the other computer's Sumo is too old to share its assistant. Update it there",
}

type Line = { text: string; tone: 'ok' | 'wait' | 'muted' }

/** Whether it answers: its link says so, or the last question to its assistant. */
function linkState(
  computer: Pick<LinkedComputer, 'state'>,
  assistant: LinkAssistant | null | undefined,
): LinkedComputer['state'] {
  return computer.state === 'connected' && assistant?.state === 'unreachable'
    ? 'connecting'
    : computer.state
}

/** The status line of a linked computer. */
export function describeLinked(
  computer: Pick<LinkedComputer, 'state'>,
  assistant: LinkAssistant | null | undefined,
): Line {
  const state = linkState(computer, assistant)
  if (state === 'connecting') return { text: 'Connecting…', tone: 'wait' }
  if (state === 'unreachable')
    return {
      text: 'Unreachable. Check that it is on and SumoLink is enabled there. Sumo keeps trying.',
      tone: 'muted',
    }
  const note = assistant ? ASSISTANT_NOTES[assistant.state] : undefined
  return note
    ? { text: `Linked, but ${note}.`, tone: 'muted' }
    : {
        text: 'Linked. This computer can use its assistant.',
        tone: 'ok',
      }
}

/** The SumoLink provider's line in the provider list. */
export function describeLinkProvider(
  link: {
    enabled: boolean
    computer: Pick<LinkedComputer, 'state'> | undefined
    assistant: LinkAssistant | null | undefined
  },
  model: string,
): string {
  if (!link.enabled) return 'SumoLink is off. Turn it on in Advanced settings.'
  const state = link.computer && linkState(link.computer, link.assistant)
  if (state === 'unreachable')
    return 'Unreachable. Check that the computer is on and SumoLink is enabled there.'
  if (state !== 'connected') return 'Connecting to the other computer…'
  const note = link.assistant
    ? ASSISTANT_NOTES[link.assistant.state]
    : undefined
  return note
    ? `Connected, but ${note}.`
    : `Connected · ${link.assistant?.model ?? model}`
}

/** What the person is told as the link comes up. |isFirst|: no other computer was linked before. */
export function linkedToast(
  assistant: LinkAssistant | null,
  isFirst: boolean,
): string {
  const note = assistant ? ASSISTANT_NOTES[assistant.state] : undefined
  if (note) return `Linked, but ${note}.`
  if (!isFirst)
    return "Linked. Choose the other computer's assistant in your providers."
  return assistant?.state === 'ready'
    ? "Linked. The assistant now uses the other computer's."
    : "Linked. The other computer's assistant appears in your providers soon."
}

/** "Computer · asks to sync · Last seen …", under a paired device's name. */
export function describeLinkDevice(d: LinkDevice): string {
  const parts: string[] = []
  if (d.kind) parts.push(d.kind === 'computer' ? 'Computer' : 'Phone')
  if (d.sync) parts.push(d.sync === 'asked' ? 'asks to sync' : 'syncs')
  parts.push(
    d.last_seen && !d.last_seen.startsWith('0001')
      ? `Last seen ${new Date(d.last_seen).toLocaleString()}`
      : 'Not seen yet',
  )
  return parts.join(' · ')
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
