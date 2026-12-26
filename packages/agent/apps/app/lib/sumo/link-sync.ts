/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sync with the computer this one is linked to. The person here asks, the
 * person there approves, and only then does that computer give its sync key.
 */
import { storage } from '@wxt-dev/storage'
import { getSumoAdapter } from './adapter'
import { getLinkControl, type LinkLinked, linkControl } from './link'

/** The chain sumo-link serves and its seed (/control/sync-handoff). */
export interface LinkSyncHandoff {
  /** "" until a chain is set */
  chain_id: string
  /** "" if the browser gave none */
  seed: string
  /** a chain of another computer that this one's profiles must leave */
  leave?: string
}

/** This profile asked, so it joins by itself once approved. */
const askedHereStorage = storage.defineItem<boolean>(
  'local:sumo-link-sync-asked',
  { fallback: false },
)

/** Asks the other computer for sync, or ends it (or the ask). */
export async function askLinkedSync(want: boolean): Promise<void> {
  await linkControl<LinkLinked>('linked/sync', {
    method: 'POST',
    body: { want },
  })
  await askedHereStorage.setValue(want)
}

const defaultDeps = {
  running: getLinkControl as () => Promise<unknown>,
  control: linkControl,
  asked: () => askedHereStorage.getValue(),
  setAsked: (asked: boolean) => askedHereStorage.setValue(asked),
  profile: () => getSumoAdapter().getSyncStatus(),
  join: (seed: string) => getSumoAdapter().joinSyncChain(seed),
}

/**
 * Joins this profile to the other computer's sync once it was approved. A
 * profile that already syncs is moved there by the browser.
 */
export async function joinApprovedSync(deps = defaultDeps): Promise<void> {
  if (!(await deps.asked()) || !(await deps.running())) return
  const { sync_state: state } = await deps.control<LinkLinked>('linked')
  if (!state) return deps.setAsked(false)
  if (state !== 'on') return
  const { chain_id: chain, seed } =
    await deps.control<LinkSyncHandoff>('sync-handoff')
  const { chainId } = await deps.profile()
  if (!seed || (chainId && chainId !== chain)) return
  if (!chainId) await deps.join(seed)
  await deps.setAsked(false)
}
