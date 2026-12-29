import { describe, expect, it } from 'bun:test'
import type { SyncStatus } from '@/lib/sumo/adapter'
import {
  describeLinkedSyncPlan,
  describeSyncDevice,
  describeSyncPlan,
  linkedSyncPlan,
  pairingPayload,
  syncHost,
  syncHostName,
  syncPlan,
} from './sumo-sync.helpers'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const profile = (over: Partial<SyncStatus> = {}): SyncStatus => ({
  available: true,
  chainId: '',
  active: false,
  serverUrl: 'http://127.0.0.1:41234/v2',
  devices: [],
  ...over,
})

describe('Sumo Sync helpers', () => {
  it('waits for both answers', () => {
    expect(syncPlan(undefined, { chain_id: '', seed: '' })).toBeUndefined()
    expect(syncPlan(profile(), undefined)).toBeUndefined()
  })

  it('picks what the card offers', () => {
    const none = { chain_id: '', seed: '' }
    const served = { chain_id: A, seed: 'w '.repeat(24).trim() }
    expect(syncPlan(profile({ available: false }), served)?.kind).toBe(
      'unavailable',
    )
    expect(syncPlan(profile(), none)?.kind).toBe('start')
    expect(syncPlan(profile(), served)?.kind).toBe('join')
    expect(syncPlan(profile({ chainId: A }), none)?.kind).toBe('serve')
    expect(syncPlan(profile({ chainId: A, active: true }), served)).toEqual({
      kind: 'on',
      active: true,
    })
    expect(syncPlan(profile({ chainId: B }), served)?.kind).toBe('moving')
    expect(
      syncPlan(profile({ chainId: B }), { chain_id: A, seed: '' })?.kind,
    ).toBe('other')
  })

  it('leaves a chain that no longer syncs this computer, and never serves it', () => {
    const left = { chain_id: '', seed: '', leave: A }
    expect(syncPlan(profile({ chainId: A }), left)?.kind).toBe('leaving')
    expect(
      syncPlan(profile({ chainId: B }), { chain_id: B, seed: 's', leave: A })
        ?.kind,
    ).toBe('on')
  })

  it('syncs a linked computer only once the other one approved', () => {
    const own = { chain_id: B, seed: 's' }
    const other = { chain_id: A, seed: 's' }
    const kind = (...args: Parameters<typeof linkedSyncPlan>) =>
      linkedSyncPlan(...args)?.kind
    expect(kind({}, undefined, own)).toBeUndefined()
    // Its own sync, or none: not the other computer's.
    expect(kind({}, profile(), { chain_id: '', seed: '' })).toBe('ask')
    expect(kind({}, profile({ chainId: B, active: true }), own)).toBe('ask')
    expect(kind({ sync_state: 'asking' }, profile(), own)).toBe('asked')
    expect(kind({ sync_state: 'asked' }, profile(), own)).toBe('asked')
    expect(kind({ sync_state: 'on' }, profile(), other)).toBe('join')
    expect(kind({ sync_state: 'on' }, profile({ chainId: B }), other)).toBe(
      'moving',
    )
    expect(kind({ sync_state: 'on' }, profile({ chainId: A }), other)).toBe(
      'on',
    )
    expect(kind({ sync: true }, profile({ chainId: A }), other)).toBe('on')
    expect(kind({}, profile({ chainId: A }), { ...own, leave: A })).toBe(
      'leaving',
    )
    expect(describeLinkedSyncPlan({ kind: 'asked' }).text).toBe(
      'Approve sync on your host for sync to work.',
    )
  })

  it('words each state', () => {
    expect(describeSyncPlan({ kind: 'on', active: true })).toEqual({
      text: 'Syncing',
      tone: 'ok',
    })
    expect(describeSyncPlan({ kind: 'on', active: false }).tone).toBe('wait')
    expect(describeSyncPlan({ kind: 'other' }).tone).toBe('error')
  })

  it('puts the seed into the pairing payload', () => {
    const p = 'sumo-link://pair?v=1&onion=x.onion&bk=k&bt=t'
    expect(pairingPayload(p, '')).toBe(p)
    const out = new URL(pairingPayload(p, 'abandon art'))
    expect(out.searchParams.get('seed')).toBe('abandon art')
    expect(out.searchParams.get('bt')).toBe('t')
  })

  it('syncs through the one linked computer that it can sync with', () => {
    const one = (id: number, name = '') => ({
      id,
      name,
      state: 'connected' as const,
      can_sync: id === 0,
    })
    const link = (...computers: ReturnType<typeof one>[]) => ({
      linked: computers.length > 0,
      reachable: true,
      tor_progress: 100,
      sync: false,
      computers,
    })
    expect(syncHostName(link())).toBe('this computer')
    expect(syncHostName(link(one(0)))).toBe('the other computer')
    expect(syncHostName(link(one(0, 'Studio'), one(1)))).toBe('Studio')
    expect(syncHost(link(one(1)))).toBeUndefined()
    expect(syncHostName(link(one(1)))).toBe('this computer')
  })

  it('names devices', () => {
    const d = {
      guid: 'g',
      name: 'PC',
      type: 'desktop_or_laptop',
      os: 'Windows',
      lastUpdated: 0,
      isCurrentDevice: true,
      supportsSelfDelete: false,
    }
    expect(describeSyncDevice(d)).toBe('Computer · Windows · this device')
    expect(
      describeSyncDevice({
        ...d,
        type: 'phone',
        os: '',
        isCurrentDevice: false,
      }),
    ).toBe('Phone')
  })
})
