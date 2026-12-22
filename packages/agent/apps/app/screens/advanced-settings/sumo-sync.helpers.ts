import type { SyncStatus } from '@/lib/sumo/adapter'

/** The chain sumo-link serves and its seed (/control/sync-handoff). */
export interface LinkSyncHandoff {
  /** "" until a chain is set */
  chain_id: string
  /** "" if the browser gave none */
  seed: string
}

export type SyncPlan =
  /** sync can't run in this profile (guest, Tor) */
  | { kind: 'unavailable' }
  /** no chain anywhere yet: this profile starts one */
  | { kind: 'start' }
  /** this computer has a chain; this profile can join it with one click */
  | { kind: 'join' }
  /** this profile is on a chain sumo-link doesn't know: tell it */
  | { kind: 'serve' }
  /** on this computer's chain */
  | { kind: 'on'; active: boolean }
  /** on an older chain; the new one's seed is there, the browser moves */
  | { kind: 'moving' }
  /** on another chain that this computer doesn't serve */
  | { kind: 'other' }

/** What the Sync part of the card offers, from the profile's and the Link's chain. */
export function syncPlan(
  profile: SyncStatus | undefined,
  link: LinkSyncHandoff | undefined,
): SyncPlan | undefined {
  if (!profile || !link) return undefined
  if (!profile.available) return { kind: 'unavailable' }
  const mine = profile.chainId
  if (!mine) return link.chain_id ? { kind: 'join' } : { kind: 'start' }
  if (!link.chain_id) return { kind: 'serve' }
  if (mine === link.chain_id) return { kind: 'on', active: profile.active }
  return link.seed ? { kind: 'moving' } : { kind: 'other' }
}

/** The status line of the Sync part. */
export function describeSyncPlan(plan: SyncPlan): {
  text: string
  tone: 'ok' | 'wait' | 'error' | 'muted'
} {
  switch (plan.kind) {
    case 'unavailable':
      return { text: 'Sync is not available in this profile.', tone: 'muted' }
    case 'start':
      return { text: 'Sync is off.', tone: 'muted' }
    case 'join':
      return {
        text: 'This computer syncs another Sumo profile. This one is not synced yet.',
        tone: 'muted',
      }
    case 'serve':
      return { text: 'Connecting sync to SumoLink…', tone: 'wait' }
    case 'on':
      return plan.active
        ? { text: 'Syncing', tone: 'ok' }
        : { text: 'Connecting sync…', tone: 'wait' }
    case 'moving':
      return {
        text: 'Moving to the new encryption key from another device…',
        tone: 'wait',
      }
    case 'other':
      return {
        text: 'This profile uses a sync chain that is not hosted on this computer.',
        tone: 'error',
      }
  }
}

/** The pairing QR with the chain's seed, so the phone joins the chain too. */
export function pairingPayload(payload: string, seed: string): string {
  if (!seed) return payload
  return `${payload}${payload.includes('?') ? '&' : '?'}seed=${encodeURIComponent(seed)}`
}

/** "Phone · Android", "This device", from a sync device. */
export function describeSyncDevice(d: SyncStatus['devices'][number]): string {
  const kind =
    d.type === 'phone'
      ? 'Phone'
      : d.type === 'tablet'
        ? 'Tablet'
        : d.type === 'desktop_or_laptop'
          ? 'Computer'
          : 'Device'
  const parts = [kind]
  if (d.os) parts.push(d.os)
  if (d.isCurrentDevice) parts.push('this device')
  return parts.join(' · ')
}
