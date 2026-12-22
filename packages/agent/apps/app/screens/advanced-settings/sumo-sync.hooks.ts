import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { linkControl } from '@/lib/sumo/link'
import type { LinkSyncHandoff } from './sumo-sync.helpers'

const PROFILE_KEY = ['sumo-sync-profile'] as const
const HANDOFF_KEY = ['sumo-sync-handoff'] as const

/** This profile's place on its sync chain (chrome.sumo.getSyncStatus). */
export function useSyncStatus(enabled: boolean) {
  return useQuery({
    queryKey: PROFILE_KEY,
    queryFn: () => getSumoAdapter().getSyncStatus(),
    enabled,
    refetchInterval: 3000,
  })
}

/** The chain this computer's SumoLink serves, and its seed. */
export function useLinkSyncHandoff(running: boolean) {
  return useQuery({
    queryKey: HANDOFF_KEY,
    queryFn: () => linkControl<LinkSyncHandoff>('sync-handoff'),
    enabled: running,
    refetchInterval: 5000,
  })
}

function useSyncMutation<A = void>(fn: (arg: A) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: PROFILE_KEY })
      queryClient.invalidateQueries({ queryKey: HANDOFF_KEY })
    },
  })
}

/** A new chain: this profile's seed goes to SumoLink, then sync starts. */
export function useStartSync() {
  return useSyncMutation(async () => {
    const adapter = getSumoAdapter()
    const { chainId, seed } = await adapter.createSyncCode()
    await linkControl('sync-chain', {
      method: 'POST',
      body: { chain_id: chainId, seed },
    })
    return adapter.joinSyncChain(seed)
  })
}

/** This profile joins the chain this computer already syncs. */
export function useJoinComputerSync() {
  return useSyncMutation(async () => {
    const { seed } = await linkControl<LinkSyncHandoff>('sync-handoff')
    if (!seed) throw new Error('SumoLink has no sync key available')
    return getSumoAdapter().joinSyncChain(seed)
  })
}

/** Tells SumoLink the chain this profile is on (it had none). */
export function useServeProfileChain() {
  return useSyncMutation(async () => {
    const { chainId, seed } = await getSumoAdapter().createSyncCode()
    return linkControl('sync-chain', {
      method: 'POST',
      body: { chain_id: chainId, seed },
    })
  })
}

export function useLeaveSync() {
  return useSyncMutation(() => getSumoAdapter().leaveSyncChain())
}

export function useRemoveSyncDevice() {
  return useSyncMutation((guid: string) =>
    getSumoAdapter().removeSyncDevice(guid),
  )
}

/**
 * "Remove and reset encryption": a new seed and chain; SumoLink clears the
 * old chain's data and hands the new seed to the other devices (this
 * computer's other profiles move by themselves).
 */
export function useResetEncryption() {
  return useSyncMutation(async () => {
    const adapter = getSumoAdapter()
    await adapter.leaveSyncChain()
    const { chainId, seed } = await adapter.createSyncCode()
    await linkControl('reset-encryption', {
      method: 'POST',
      body: { chain_id: chainId, seed },
    })
    return adapter.joinSyncChain(seed)
  })
}
