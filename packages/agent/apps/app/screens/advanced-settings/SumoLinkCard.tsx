import { Loader2, Smartphone } from 'lucide-react'
import { type FC, useCallback, useEffect, useRef, useState } from 'react'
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
import { Switch } from '@/components/ui/switch'
import { type LinkPairing, linkedComputers } from '@/lib/sumo/link'
import { useIsMac } from '@/lib/useIsMac'
import { cn } from '@/lib/utils'
import { useLlmProviders } from '@/modules/llm-providers/llm-providers.hooks'
import { GetForAndroid } from './GetForAndroid'
import { PhoneFolderRow } from './PhoneFolderRow'
import { SettingsCard } from './SettingsCard'
import { StartRow } from './StartRow'
import { LinkDevices } from './SumoLinkDevices'
import { LinkBox, LinkedRow } from './SumoLinkLinked'
import { PairingBox } from './SumoLinkPairing'
import { SumoSyncSection } from './SumoSyncSection'
import {
  describeLinkStatus,
  SUMO_LINK_ANCHOR,
  SUMO_LINK_TRAY_ANCHOR,
} from './sumo-link.helpers'
import {
  useLinkDevices,
  useLinkEnabled,
  useLinked,
  useLinkRunning,
  useLinkStatus,
  useLinkTrayOnClose,
  usePairStart,
  useResetAddress,
  useSetLinkEnabled,
  useSetLinkTrayOnClose,
} from './sumo-link.hooks'
import { syncPlan } from './sumo-sync.helpers'
import { useLinkSyncHandoff, useSyncStatus } from './sumo-sync.hooks'

/** Explains SumoLink in the card and in the assistant settings' ⓘ. */
export const SUMO_LINK_TIP =
  "SumoLink lets your phone use this computer's AI model and sync your bookmarks, passwords and settings with this computer, over a private encrypted link. Another computer can use its assistant too, and syncs only if you approve it here. No open ports, no account, and no data on our servers. While it is on, a small helper keeps running after Sumo closes, so your phone can reach this computer."

/**
 * SumoLink (Settings > Advanced): the global switch, off by default; while
 * on, the status, pairing a phone, the paired phones and resetting the address.
 */
/** Explains the tray switch (Windows and Linux: a Mac app keeps running anyway). */
export const SUMO_LINK_TRAY_TIP =
  "Closing Sumo keeps it running in the system tray, so your phone's assistant can still reach this computer. Click the tray icon to open Sumo again. When this is off, closing Sumo quits it."

/** Keep Sumo running in the tray when closed; shown while SumoLink is on. */
const TrayRow: FC<{ highlighted: boolean }> = ({ highlighted }) => {
  const tray = useLinkTrayOnClose()
  const setTray = useSetLinkTrayOnClose()
  const ref = useRef<HTMLDivElement>(null)

  // The row appears once the switch has loaded: scroll it into view then.
  useEffect(() => {
    if (highlighted && !tray.isLoading) {
      ref.current?.scrollIntoView({ block: 'center' })
    }
  }, [highlighted, tray.isLoading])

  return (
    <div
      ref={ref}
      id={SUMO_LINK_TRAY_ANCHOR}
      className={cn(
        'flex items-center justify-between gap-4 rounded-lg',
        highlighted && 'p-3 ring-2 ring-[var(--accent-blue)]',
      )}
    >
      <div className="space-y-0.5">
        <Label htmlFor="sumo-link-tray-switch">
          Keep Sumo running in the tray when closed
        </Label>
        <p className="text-muted-foreground text-xs">{SUMO_LINK_TRAY_TIP}</p>
      </div>
      <Switch
        id="sumo-link-tray-switch"
        checked={tray.data !== false}
        disabled={tray.isLoading || setTray.isPending}
        onCheckedChange={(checked) =>
          setTray.mutate(checked, {
            onError: (error) =>
              toast.error(`Tray setting failed: ${error.message}`),
          })
        }
      />
    </div>
  )
}

export const SumoLinkCard: FC<{
  highlighted: boolean
  trayHighlighted?: boolean
}> = ({ highlighted, trayHighlighted = false }) => {
  const enabled = useLinkEnabled()
  const setEnabled = useSetLinkEnabled()
  const on = enabled.data === true
  const running = useLinkRunning(on)
  const isRunning = on && running.data === true
  const status = useLinkStatus(isRunning)
  const devices = useLinkDevices(isRunning)
  const pairStart = usePairStart()
  const resetAddress = useResetAddress()
  const [pairing, setPairing] = useState<LinkPairing | null>(null)
  const [entering, setEntering] = useState(false)
  const linkedQuery = useLinked(isRunning)
  const computers = linkedComputers(linkedQuery.data)
  const linked = computers.length > 0
  const { providers, isLoading, isUnavailable } = useLlmProviders()
  const noAssistant = !isLoading && !isUnavailable && providers.length === 0
  const [confirmReset, setConfirmReset] = useState(false)
  const line = describeLinkStatus(status.data, isRunning)
  // The phone joins the sync chain too when this profile is on the computer's.
  const profileSync = useSyncStatus(isRunning)
  const handoff = useLinkSyncHandoff(isRunning)
  const qrSeed =
    syncPlan(profileSync.data, handoff.data)?.kind === 'on'
      ? (handoff.data?.seed ?? '')
      : ''
  const [autoStartSync, setAutoStartSync] = useState(false)
  const autoStartDone = useCallback(() => setAutoStartSync(false), [])
  const isMac = useIsMac()

  useEffect(() => {
    if (!on) {
      setPairing(null)
      setEntering(false)
    }
  }, [on])

  return (
    <SettingsCard
      id={SUMO_LINK_ANCHOR}
      highlighted={highlighted}
      icon={<Smartphone className="size-4" />}
      title="SumoLink"
      description="Use this computer's AI model and sync from your phone, anywhere, over a private encrypted link."
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="sumo-link-enabled">Turn on SumoLink</Label>
            <p className="text-muted-foreground text-xs">{SUMO_LINK_TIP}</p>
          </div>
          <Switch
            id="sumo-link-enabled"
            checked={on}
            disabled={enabled.isLoading || setEnabled.isPending}
            onCheckedChange={(checked) =>
              setEnabled.mutate(checked, {
                onSuccess: () => setAutoStartSync(checked),
                onError: (error) =>
                  toast.error(`SumoLink setting failed: ${error.message}`),
              })
            }
          />
        </div>

        {(devices.data?.length ?? 0) === 0 && !pairing && !linked && (
          <GetForAndroid linkOn={on} />
        )}

        {on && (
          <>
            {isMac === false && <TrayRow highlighted={trayHighlighted} />}

            <StartRow isMac={isMac} />

            <PhoneFolderRow />

            {linked ? (
              computers.map((computer) => (
                <LinkedRow key={computer.id} computer={computer} />
              ))
            ) : (
              <p
                className={cn(
                  'flex items-center gap-2 text-sm',
                  line.tone === 'ok' && 'text-green-600 dark:text-green-400',
                  line.tone === 'error' && 'text-red-600 dark:text-red-400',
                  line.tone === 'wait' && 'text-muted-foreground',
                )}
                data-testid="sumo-link-status"
              >
                {line.tone === 'wait' && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                {line.text}
              </p>
            )}

            {!linked && pairing ? (
              <PairingBox
                pairing={pairing}
                seed={qrSeed}
                onDone={() => setPairing(null)}
              />
            ) : entering ? (
              <LinkBox isFirst={!linked} onDone={() => setEntering(false)} />
            ) : linked ? (
              !computers[0].is_only && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!isRunning}
                  onClick={() => setEntering(true)}
                >
                  Link another computer
                </Button>
              )
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!isRunning || pairStart.isPending}
                  onClick={() =>
                    pairStart.mutate(undefined, {
                      onSuccess: setPairing,
                      onError: (error) =>
                        toast.error(`Pairing failed: ${error.message}`),
                    })
                  }
                >
                  Pair device
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!isRunning}
                  onClick={() => setEntering(true)}
                >
                  Enter code
                </Button>
              </div>
            )}

            {!linked && devices.data && devices.data.length > 0 && (
              <LinkDevices devices={devices.data} noAssistant={noAssistant} />
            )}

            {!linked && status.data?.onion && (
              <div className="flex items-center justify-between gap-4">
                <p className="text-muted-foreground text-xs">
                  Create a new link address if someone else saw a pairing code
                  or a device was lost. Paired devices update automatically.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!isRunning || resetAddress.isPending}
                  onClick={() => setConfirmReset(true)}
                >
                  Reset link address
                </Button>
              </div>
            )}

            <SumoSyncSection
              running={isRunning}
              linked={linkedQuery.data}
              autoStart={autoStartSync}
              onAutoStartDone={autoStartDone}
            />
          </>
        )}
      </div>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset the link address?</AlertDialogTitle>
            <AlertDialogDescription>
              Paired devices move to the new address the next time they connect.
              A device that stays offline for more than 7 days must be paired
              again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                resetAddress.mutate(undefined, {
                  onSuccess: () => toast.success('New link address created'),
                  onError: (error) =>
                    toast.error(`Reset failed: ${error.message}`),
                })
              }
            >
              Reset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  )
}
