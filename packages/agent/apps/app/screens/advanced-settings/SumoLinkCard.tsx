import { QRCodeSVG } from '@rc-component/qrcode'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { LlmProviderConfig } from '@/lib/llm-providers/types'
import { type LinkLinked, type LinkPairing, linkControl } from '@/lib/sumo/link'
import { useIsMac } from '@/lib/useIsMac'
import { cn } from '@/lib/utils'
import { useLlmProviders } from '@/modules/llm-providers/llm-providers.hooks'
import { GetForAndroid } from './GetForAndroid'
import { PhoneFolderRow } from './PhoneFolderRow'
import { SettingsCard } from './SettingsCard'
import { StartRow } from './StartRow'
import { SumoSyncSection } from './SumoSyncSection'
import {
  describeLinkStatus,
  SUMO_LINK_ANCHOR,
  SUMO_LINK_TRAY_ANCHOR,
  timeLeft,
} from './sumo-link.helpers'
import {
  useLinkByCode,
  useLinkDevices,
  useLinkEnabled,
  useLinked,
  useLinkRunning,
  useLinkStatus,
  useLinkTrayOnClose,
  usePairCancel,
  usePairCode,
  usePairStart,
  useRemoveDevice,
  useResetAddress,
  useSetLinkEnabled,
  useSetLinkTrayOnClose,
  useUnlink,
} from './sumo-link.hooks'
import { pairingPayload, syncPlan } from './sumo-sync.helpers'
import { useLinkSyncHandoff, useSyncStatus } from './sumo-sync.hooks'

/** Explains SumoLink in the card and in the assistant settings' ⓘ. */
export const SUMO_LINK_TIP =
  "SumoLink lets your phone use this computer's AI model and sync your bookmarks, passwords and settings with this computer, over a private encrypted link. No open ports, no account, and no data on our servers. While it is on, a small helper keeps running after Sumo closes, so your phone can reach this computer."

/** The pairing box: its QR, or the same pairing as a code to type (a device with no camera). */
const PairingQr: FC<{
  pairing: LinkPairing
  seed: string
  onDone: () => void
}> = ({ pairing, seed, onDone }) => {
  const [now, setNow] = useState(Date.now())
  const [showCode, setShowCode] = useState(false)
  const pairCode = usePairCode()
  const pairCancel = usePairCancel()
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const left = timeLeft(pairing.expires, now)
  const text = pairingPayload(pairing.payload, seed)
  const code = pairCode.data?.code
  const toggleCode = () => {
    if (showCode || code) {
      setShowCode(!showCode)
      return
    }
    pairCode.mutate(text, {
      onSuccess: () => setShowCode(true),
      onError: (error) => toast.error(`Code failed: ${error.message}`),
    })
  }
  return (
    <div className="space-y-4 rounded-lg border border-border p-4">
      <div className="flex items-start gap-4">
        {showCode && code ? (
          <div
            className="flex size-[184px] shrink-0 select-all items-center justify-center rounded-md border border-border font-mono font-semibold text-lg tracking-wide"
            data-testid="sumo-link-code"
          >
            {code}
          </div>
        ) : (
          <div className="rounded-md bg-white p-2">
            <QRCodeSVG
              value={text}
              size={168}
              level="M"
              data-testid="sumo-link-qr"
            />
          </div>
        )}
        <div className="space-y-2 text-sm">
          <p>Scan this with Sumo on your Android device.</p>
          <p>Don't have a camera? Use a code instead.</p>
          <Button
            variant="outline"
            size="sm"
            disabled={pairCode.isPending}
            onClick={toggleCode}
          >
            {showCode ? 'Show QR code' : 'Show code'}
          </Button>
          <p className="text-muted-foreground text-xs">
            Expires in 10 minutes ({left}). Don't save or share it as it lets
            anyone use this computer's Sumo Assistant.
          </p>
        </div>
      </div>
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            pairCancel.mutate(pairing.payload)
            onDone()
          }}
        >
          Close
        </Button>
      </div>
    </div>
  )
}

/** The assistant's name for the other computer's model, once this one is linked. */
const LINKED_MODEL_NAME = 'Linked computer'

/** The other computer's model as this computer's assistant model (its first model), made the default. */
async function addLinkedModel(
  save: (p: LlmProviderConfig) => Promise<LlmProviderConfig>,
  setDefault: (id: string) => Promise<void>,
): Promise<boolean> {
  const linked = await linkControl<LinkLinked>('linked')
  if (!linked.ai_url) return false
  const res = await fetch(`${linked.ai_url}/models`)
  const models = (await res.json()) as { data?: { id?: string }[] }
  const modelId = models.data?.[0]?.id ?? ''
  if (!res.ok || !modelId) return false
  const now = Date.now()
  const saved = await save({
    id: crypto.randomUUID(),
    type: 'openai-compatible',
    name: LINKED_MODEL_NAME,
    baseUrl: linked.ai_url,
    modelId,
    supportsImages: true,
    contextWindow: 128000,
    temperature: 0.2,
    createdAt: now,
    updatedAt: now,
  })
  await setDefault(saved.id)
  return true
}

/** Enter code: links this computer to another one with the code that one shows. */
const LinkBox: FC<{ onDone: () => void }> = ({ onDone }) => {
  const [code, setCode] = useState('')
  const link = useLinkByCode()
  const { saveProvider, setDefaultProvider } = useLlmProviders()
  const submit = () =>
    link.mutate(code.trim(), {
      onSuccess: async () => {
        const model = await addLinkedModel(
          saveProvider,
          setDefaultProvider,
        ).catch(() => false)
        toast.success(
          model
            ? "Linked. The assistant now uses the other computer's model."
            : 'Linked. The other computer has no model to share yet.',
        )
        onDone()
      },
      onError: (error) => toast.error(`Link failed: ${error.message}`),
    })
  return (
    <div className="space-y-4 rounded-lg border border-border p-4">
      <div className="space-y-2 text-sm">
        <p>
          Type the code the other computer shows. This computer then uses its AI
          model and sync, and pairs no devices of its own.
        </p>
        <div className="flex items-center gap-2">
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && code.trim() && !link.isPending) submit()
            }}
            placeholder="K7QM-2XPD-9RTA"
            aria-label="Code"
            autoFocus
            spellCheck={false}
            autoComplete="off"
            disabled={link.isPending}
            className="h-8 max-w-[220px] font-mono uppercase"
            data-testid="sumo-link-enter-code"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={!code.trim() || link.isPending}
            onClick={submit}
          >
            {link.isPending && <Loader2 className="size-3.5 animate-spin" />}
            Link
          </Button>
        </div>
        {link.isPending && (
          <p className="text-muted-foreground text-xs">
            Finding the other computer over Tor. This can take a minute.
          </p>
        )}
      </div>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  )
}

/** Linked to another computer: what it gives, and Unlink (its model leaves the assistant too). */
const LinkedRow: FC<{ linked: LinkLinked }> = ({ linked }) => {
  const unlink = useUnlink()
  const { providers, deleteProvider } = useLlmProviders()
  return (
    <div className="flex items-center justify-between gap-4">
      <p
        className={cn(
          'flex items-center gap-2 text-sm',
          linked.reachable
            ? 'text-green-600 dark:text-green-400'
            : 'text-muted-foreground',
        )}
        data-testid="sumo-link-linked"
      >
        {!linked.reachable && <Loader2 className="size-3.5 animate-spin" />}
        {linked.reachable
          ? 'Linked to another computer: this one uses its AI model and sync.'
          : 'Linked to another computer. Connecting…'}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={unlink.isPending}
        onClick={() =>
          unlink.mutate(undefined, {
            onSuccess: async () => {
              for (const p of providers) {
                if (linked.ai_url && p.baseUrl === linked.ai_url) {
                  await deleteProvider(p.id).catch(() => undefined)
                }
              }
            },
            onError: (error) => toast.error(`Unlink failed: ${error.message}`),
          })
        }
      >
        Unlink
      </Button>
    </div>
  )
}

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
  const removeDevice = useRemoveDevice()
  const resetAddress = useResetAddress()
  const [pairing, setPairing] = useState<LinkPairing | null>(null)
  const [entering, setEntering] = useState(false)
  const linkedQuery = useLinked(isRunning)
  const linked = linkedQuery.data?.linked ? linkedQuery.data : null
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
              <LinkedRow linked={linked} />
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

            {linked ? null : pairing ? (
              <PairingQr
                pairing={pairing}
                seed={qrSeed}
                onDone={() => setPairing(null)}
              />
            ) : entering ? (
              <LinkBox onDone={() => setEntering(false)} />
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

            {!linked && (devices.data?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <Label>Paired phones</Label>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {devices.data?.map((d) => (
                    <li
                      key={d.id}
                      className="flex items-center justify-between gap-4 px-3 py-2 text-sm"
                    >
                      <div>
                        <div>{d.name || 'Phone'}</div>
                        <div className="text-muted-foreground text-xs">
                          {d.last_seen && !d.last_seen.startsWith('0001')
                            ? `Last seen ${new Date(d.last_seen).toLocaleString()}`
                            : 'Not seen yet'}
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={removeDevice.isPending}
                        onClick={() =>
                          removeDevice.mutate(d.id, {
                            onError: (error) =>
                              toast.error(`Remove failed: ${error.message}`),
                          })
                        }
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!linked && status.data?.onion && (
              <div className="flex items-center justify-between gap-4">
                <p className="text-muted-foreground text-xs">
                  Create a new link address if someone else saw a pairing code
                  or a phone was lost. Paired phones update automatically.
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
              Paired phones move to the new address the next time they connect.
              A phone that stays offline for more than 7 days must be paired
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
