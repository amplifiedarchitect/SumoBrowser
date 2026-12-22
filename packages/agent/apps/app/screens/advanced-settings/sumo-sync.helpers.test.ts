import { describe, expect, it } from 'bun:test'
import type { SyncStatus } from '@/lib/sumo/adapter'
import {
  describeSyncDevice,
  describeSyncPlan,
  pairingPayload,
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
