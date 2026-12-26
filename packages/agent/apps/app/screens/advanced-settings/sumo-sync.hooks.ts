import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { linkControl } from '@/lib/sumo/link'
import { askLinkedSync, type LinkSyncHandoff } from '@/lib/sumo/link-sync'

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

/** Gives SumoLink this profile's chain (a new one's while it has none), and its seed. */
async function giveChain(): Promise<string> {
  const { chainId, seed } = await getSumoAdapter().createSyncCode()
  await linkControl('sync-chain', {
    method: 'POST',
    body: { chain_id: chainId, seed },
  })
  return seed
}

async function startSync(): Promise<boolean> {
  const seed = await giveChain()
  return getSumoAdapter().joinSyncChain(seed)
}

/** Sync runs on this computer, with its key, so a device can join it. */
export async function serveComputerSync(): Promise<void> {
  const handoff = await linkControl<LinkSyncHandoff>('sync-handoff')
  if (handoff.chain_id && handoff.seed) return
  const { chainId } = await getSumoAdapter().getSyncStatus()
  await (chainId ? giveChain() : startSync())
}

/** A new chain: this profile's seed goes to SumoLink, then sync starts. */
export function useStartSync() {
  return useSyncMutation(startSync)
}

/** On a linked computer: asks the other one for its sync, or ends that. */
export function useAskLinkedSync() {
  return useSyncMutation(askLinkedSync)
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
  return useSyncMutation(giveChain)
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
