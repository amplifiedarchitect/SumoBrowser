const DISMISS_DURATION = 7 * 24 * 60 * 60 * 1000

/** A dismissal this far ahead never runs out ("Don't show this again"). */
export function dismissedForGood(now = Date.now()): number {
  return now + 100 * 365 * 24 * 60 * 60 * 1000
}

/**
 * Whether the import prompt may show. Sync brings the bookmarks, passwords and
 * history itself, so once this profile syncs the prompt is over for good.
 */
export async function resolveImportHint(
  deps: {
    dismissedAt: () => Promise<number | null>
    dismiss: (at: number) => Promise<void>
    syncStatus: () => Promise<{ chainId: string }>
  },
  now = Date.now(),
): Promise<boolean> {
  const dismissedAt = await deps.dismissedAt()
  if (dismissedAt && now - dismissedAt < DISMISS_DURATION) return false
  // No sync in this browser or profile: the prompt keeps its own rule.
  const syncs = await deps.syncStatus().then(
    (status) => status.chainId !== '',
    () => false,
  )
  if (syncs) await deps.dismiss(dismissedForGood(now))
  return !syncs
}
