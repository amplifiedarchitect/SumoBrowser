import { Loader2 } from 'lucide-react'
import { type FC, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import {
  describeSyncDevice,
  describeSyncPlan,
  syncPlan,
} from './sumo-sync.helpers'
import {
  useJoinComputerSync,
  useLeaveSync,
  useLinkSyncHandoff,
  useRemoveSyncDevice,
  useResetEncryption,
  useServeProfileChain,
  useStartSync,
  useSyncStatus,
} from './sumo-sync.hooks'

const fail = (what: string) => (error: Error) =>
  toast.error(`${what} failed: ${error.message}`)

/**
 * Sumo Sync, inside the SumoLink card: this profile's bookmarks, passwords,
 * history and settings, end-to-end encrypted, synced through this computer's
 * SumoLink. |autoStart|: the switch was
 * just turned on here, so a first chain starts by itself.
 */
export const SumoSyncSection: FC<{
  running: boolean
  autoStart: boolean
  onAutoStartDone: () => void
}> = ({ running, autoStart, onAutoStartDone }) => {
  const profile = useSyncStatus(running)
  const handoff = useLinkSyncHandoff(running)
  const plan = syncPlan(profile.data, handoff.data)
  const start = useStartSync()
  const join = useJoinComputerSync()
  const serve = useServeProfileChain()
  const leave = useLeaveSync()
  const removeDevice = useRemoveSyncDevice()
  const reset = useResetEncryption()
  const [confirmReset, setConfirmReset] = useState(false)
  const served = useRef(false)
  const busy =
    start.isPending ||
    join.isPending ||
    serve.isPending ||
    leave.isPending ||
    reset.isPending

  // Turning the Link on starts the first chain (the computer is its first
  // device); a profile on a chain the Link doesn't know tells it once.
  useEffect(() => {
    if (!plan) return
    if (autoStart) {
      onAutoStartDone()
      if (plan.kind === 'start')
        start.mutate(undefined, { onError: fail('Sync') })
    }
    if (plan.kind === 'serve' && !served.current) {
      served.current = true
      serve.mutate(undefined, { onError: fail('Sync') })
    }
  }, [plan, autoStart, onAutoStartDone, start, serve])

  if (!running) return null
  const line = plan
    ? describeSyncPlan(plan)
    : { text: 'Loading sync status…', tone: 'wait' as const }
  const devices = plan?.kind === 'on' ? (profile.data?.devices ?? []) : []

  return (
    <div className="space-y-3 border-border border-t pt-4">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label>Sync</Label>
          <p className="text-muted-foreground text-xs">
            Bookmarks, passwords, history and settings, encrypted with a key
            only your devices hold. Synced through this computer, with no
            account.
          </p>
        </div>
        {plan?.kind === 'start' && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => start.mutate(undefined, { onError: fail('Sync') })}
          >
            Turn on sync
          </Button>
        )}
        {plan?.kind === 'join' && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !handoff.data?.seed}
            onClick={() => join.mutate(undefined, { onError: fail('Sync') })}
          >
            Sync this profile
          </Button>
        )}
        {(plan?.kind === 'on' || plan?.kind === 'other') && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              leave.mutate(undefined, { onError: fail('Turning sync off') })
            }
          >
            Turn off sync
          </Button>
        )}
      </div>

      <p
        className={cn(
          'flex items-center gap-2 text-sm',
          line.tone === 'ok' && 'text-green-600 dark:text-green-400',
          line.tone === 'error' && 'text-red-600 dark:text-red-400',
          (line.tone === 'wait' || line.tone === 'muted') &&
            'text-muted-foreground',
        )}
        data-testid="sumo-sync-status"
      >
        {(line.tone === 'wait' || busy) && (
          <Loader2 className="size-3.5 animate-spin" />
        )}
        {line.text}
      </p>

      {devices.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {devices.map((d) => (
            <li
              key={d.guid}
              className="flex items-center justify-between gap-4 px-3 py-2 text-sm"
            >
              <div>
                <div>{d.name || 'Device'}</div>
                <div className="text-muted-foreground text-xs">
                  {describeSyncDevice(d)}
                  {d.lastUpdated > 0 &&
                    ` · synced ${new Date(d.lastUpdated * 1000).toLocaleString()}`}
                </div>
              </div>
              {!d.isCurrentDevice && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={removeDevice.isPending}
                  onClick={() =>
                    removeDevice.mutate(d.guid, { onError: fail('Remove') })
                  }
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {plan?.kind === 'on' && (
        <div className="flex items-center justify-between gap-4">
          <p className="text-muted-foreground text-xs">
            Create a new encryption key if someone else saw your sync key.
            Existing encrypted copies are deleted, and every device uploads its
            data again.
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => setConfirmReset(true)}
          >
            Remove and reset encryption
          </Button>
        </div>
      )}

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset the sync encryption?</AlertDialogTitle>
            <AlertDialogDescription>
              Sync gets a new key. SumoLink deletes the copies encrypted with
              the old one, and every device uploads its data again. This
              computer&apos;s other Sumo profiles update automatically, and
              phones update the next time they connect. Your data on this
              computer is kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                reset.mutate(undefined, {
                  onSuccess: () => toast.success('New sync key created'),
                  onError: fail('Reset'),
                })
              }
            >
              Reset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
