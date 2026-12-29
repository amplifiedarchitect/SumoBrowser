import type { SyncStatus } from '@/lib/sumo/adapter'
import {
  type LinkedComputer,
  type LinkLinked,
  linkedComputers,
  linkedName,
} from '@/lib/sumo/link'
import type { LinkSyncHandoff } from '@/lib/sumo/link-sync'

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
  /** on the other computer's chain, which no longer syncs this one: the browser leaves it */
  | { kind: 'leaving' }

/** What the Sync part of the card offers, from the profile's and the Link's chain. */
export function syncPlan(
  profile: SyncStatus | undefined,
  link: LinkSyncHandoff | undefined,
): SyncPlan | undefined {
  if (!profile || !link) return undefined
  if (!profile.available) return { kind: 'unavailable' }
  const mine = profile.chainId
  if (mine && mine === link.leave) return { kind: 'leaving' }
  if (!mine) return link.chain_id ? { kind: 'join' } : { kind: 'start' }
  if (!link.chain_id) return { kind: 'serve' }
  if (mine === link.chain_id) return { kind: 'on', active: profile.active }
  return link.seed ? { kind: 'moving' } : { kind: 'other' }
}

export type LinkedSyncPlan =
  | { kind: 'unavailable' }
  /** not synced with the other computer: one click asks it */
  | { kind: 'ask' }
  /** asked; the person there has not approved it */
  | { kind: 'asked' }
  /** approved, for another profile here: this one can join with one click */
  | { kind: 'join' }
  /** the browser is moving this profile there */
  | { kind: 'moving' }
  | { kind: 'on'; active: boolean }
  /** sync ended: the browser takes this profile off the other's chain */
  | { kind: 'leaving' }

/** The linked computer that this one can sync with. */
export function syncHost(
  linked: LinkLinked | undefined,
): LinkedComputer | undefined {
  return linkedComputers(linked).find((computer) => computer.can_sync)
}

/** The computer that the sync goes through, in a sentence. */
export function syncHostName(linked: LinkLinked | undefined): string {
  const host = syncHost(linked)
  if (!host) return 'this computer'
  return linkedComputers(linked).length > 1
    ? linkedName(host)
    : 'the other computer'
}

/** The Sync part on a computer linked to another one. */
export function linkedSyncPlan(
  linked: Partial<Pick<LinkLinked, 'sync' | 'sync_state'>>,
  profile: SyncStatus | undefined,
  link: LinkSyncHandoff | undefined,
): LinkedSyncPlan | undefined {
  if (!profile || !link) return undefined
  if (!profile.available) return { kind: 'unavailable' }
  const mine = profile.chainId
  // An older helper names no state; it syncs as soon as it is linked.
  const state = linked.sync_state ?? (linked.sync ? 'on' : undefined)
  if (state !== 'on') {
    if (state) return { kind: 'asked' }
    return { kind: mine && mine === link.leave ? 'leaving' : 'ask' }
  }
  if (!mine) return { kind: 'join' }
  return mine === link.chain_id
    ? { kind: 'on', active: profile.active }
    : { kind: 'moving' }
}

type SyncLine = { text: string; tone: 'ok' | 'wait' | 'error' | 'muted' }

const LEAVING: SyncLine = { text: 'Turning sync off…', tone: 'wait' }

export function describeLinkedSyncPlan(plan: LinkedSyncPlan): SyncLine {
  switch (plan.kind) {
    case 'unavailable':
      return { text: 'Sync is not available in this profile.', tone: 'muted' }
    case 'ask':
      return { text: 'Not synced with the other computer.', tone: 'muted' }
    case 'asked':
      return {
        text: 'Approve sync on your host for sync to work.',
        tone: 'wait',
      }
    case 'join':
      return {
        text: 'Approved. This profile is not synced yet.',
        tone: 'muted',
      }
    case 'moving':
      return { text: 'Approved. Connecting sync…', tone: 'wait' }
    case 'on':
      return plan.active
        ? { text: 'Syncing with the other computer', tone: 'ok' }
        : { text: 'Connecting sync…', tone: 'wait' }
    case 'leaving':
      return LEAVING
  }
}

/** The status line of the Sync part. */
export function describeSyncPlan(plan: SyncPlan): SyncLine {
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
    case 'leaving':
      return LEAVING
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
