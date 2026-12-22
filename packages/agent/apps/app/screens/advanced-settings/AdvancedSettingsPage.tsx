import {
  AppWindow,
  Bell,
  CloudDownload,
  Cpu,
  Loader2,
  MessageSquare,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Zap,
} from 'lucide-react'
import { type FC, type ReactNode, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  MAX_STEPS_BOUNDS,
  useAdvancedSettings,
} from '@/lib/advanced-settings/advancedSettingsStorage'
import { useProvidersQuery } from '@/modules/llm-providers/llm-providers.hooks'
import {
  useAutomationTabLimitEnabled,
  useSetAutomationTabLimitEnabled,
} from './automation-tab-limit.hooks'
import {
  useCloseWarningEnabled,
  useSetCloseWarningEnabled,
} from './close-warning.hooks'
import {
  useComponentUpdatesEnabled,
  useSetComponentUpdatesEnabled,
} from './google-components.hooks'
import {
  IdleMinutesField,
  KEEP_WARM_ANCHOR,
  KeepWarmChoice,
} from './KeepWarmField'
import {
  type LlamaStatus,
  useLlamaStatus,
  useUnloadLlama,
} from './llama-control.hooks'
import { SettingsCard } from './SettingsCard'
import { SumoLinkCard } from './SumoLinkCard'
import {
  SHIELDS_PROTECTIONS,
  type ShieldsSite,
  useResetShieldsSite,
  useSetShieldsDefault,
  useSetShieldsEnabled,
  useShieldsDefaults,
  useShieldsEnabled,
  useShieldsSites,
} from './shields.hooks'
import {
  type StrataStatus,
  useStrataControl,
  useStrataStatus,
} from './strata-control.hooks'
import { isLinkHighlight, SUMO_LINK_TRAY_ANCHOR } from './sumo-link.helpers'
import {
  NOTICE_INTERVAL_OPTIONS,
  SUMO_DONATE_URL,
  useNoticesEnabled,
  useNoticesInterval,
  useSetNoticesEnabled,
  useSetNoticesInterval,
} from './sumo-notices.hooks'
import { TOR_ANCHOR, TorBridgesCard } from './TorBridgesCard'
import { WhatsNewCard } from './WhatsNewCard'

/** The browser links here: #/settings/advanced?highlight=<anchor> (DRM notice, Shields panel). */
const COMPONENT_UPDATES_ANCHOR = 'google-component-updates'
const SHIELDS_ANCHOR = 'shields'
/** The notification popup's "Turn off these notifications" link lands here. */
const SUMO_NOTICES_ANCHOR = 'sumo-notifications'

function parseWholeNumber(value: string): number | null {
  const n = Number.parseInt(value, 10)
  return Number.isNaN(n) ? null : n
}

/**
 * Sumo notifications: on/off and the rate. Turning them off asks once, in few
 * words, to keep them or to send a tip; closing the question keeps them on.
 */
const SumoNoticesCard: FC<{ highlighted: boolean }> = ({ highlighted }) => {
  const enabled = useNoticesEnabled()
  const setEnabled = useSetNoticesEnabled()
  const rate = useNoticesInterval()
  const setRate = useSetNoticesInterval()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const keepButton = useRef<HTMLButtonElement>(null)

  const save = (on: boolean) =>
    setEnabled.mutate(on, {
      onError: (error) =>
        toast.error(`Sumo notifications setting failed: ${error.message}`),
    })

  return (
    <SettingsCard
      id={SUMO_NOTICES_ANCHOR}
      highlighted={highlighted}
      icon={<Bell className="size-4" />}
      title="Sumo notifications"
      description="Short notices from Amplified Architect: a new Sumo version, a new episode or a new course."
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="sumo-notices-enabled">
              Show Sumo notifications
            </Label>
            <p className="text-muted-foreground text-xs">
              Shown at the bottom right of your screen, at most once every few
              days. Never shown in full screen, in Incognito or Tor windows, or
              while you're away. Notices are selected on your device, and
              nothing about you is sent.
            </p>
          </div>
          <Switch
            id="sumo-notices-enabled"
            checked={enabled.data ?? true}
            disabled={enabled.isLoading || setEnabled.isPending}
            onCheckedChange={(checked) =>
              checked ? save(true) : setConfirmOpen(true)
            }
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="sumo-notices-interval">How often</Label>
          <Select
            value={String(rate.data ?? 3)}
            disabled={
              enabled.data === false || rate.isLoading || setRate.isPending
            }
            onValueChange={(value) =>
              setRate.mutate(Number(value), {
                onError: (error) =>
                  toast.error(
                    `Sumo notifications setting failed: ${error.message}`,
                  ),
              })
            }
          >
            <SelectTrigger id="sumo-notices-interval" className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {NOTICE_INTERVAL_OPTIONS.map((option) => (
                <SelectItem key={option.days} value={String(option.days)}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            keepButton.current?.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Turn off Sumo notifications?</AlertDialogTitle>
            <AlertDialogDescription>
              They help keep Sumo free and independent, and you'll see one every
              few days at most.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-muted-foreground text-sm">
            Prefer to support Sumo another way?{' '}
            <a
              href={SUMO_DONATE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[var(--accent-blue)] hover:underline"
            >
              Send a tip ⚡
            </a>
          </p>
          <AlertDialogFooter>
            <AlertDialogAction ref={keepButton}>Keep on</AlertDialogAction>
            <AlertDialogCancel onClick={() => save(false)}>
              Turn off
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  )
}

function describeStatus(status: LlamaStatus | undefined): ReactNode {
  if (!status) return 'Checking the local runtime...'
  if (!status.supported) {
    return `Runtime status unavailable${status.reason ? ` (${status.reason})` : ''}`
  }
  if (!status.loaded_model) return 'No model loaded (GPU free)'
  return (
    <>
      <span className="font-medium">Loaded: {status.loaded_model}</span>
      {typeof status.unload_eligible_in_s === 'number' && (
        <span className="block text-muted-foreground text-xs">
          Unloads after about {status.unload_eligible_in_s}s idle
        </span>
      )}
    </>
  )
}

function describeStrataStatus(
  name: string,
  status: StrataStatus | undefined,
): ReactNode {
  if (!status) return `Checking the ${name} server...`
  if (!status.supported) {
    return `${name} status unavailable${status.reason ? ` (${status.reason})` : ''}`
  }
  if (!status.loaded) {
    return `Not loaded (GPU free)${status.model ? `: ${status.model}` : ''}`
  }
  return (
    <span className="font-medium">
      Loaded: {status.model ?? 'unknown model'}
    </span>
  )
}

/**
 * Sumo: the SumoServe or Strata server behind its provider (one card each).
 * It loads and unloads its own model; its idle timer is its own setting,
 * never changed from here.
 */
const StrataRuntimeCard: FC<{ name: string; baseUrl: string | undefined }> = ({
  name,
  baseUrl,
}) => {
  const status = useStrataStatus(baseUrl, true)
  const load = useStrataControl(baseUrl, 'load')
  const unload = useStrataControl(baseUrl, 'unload')
  const busy = load.isPending || unload.isPending
  const loaded = status.data?.loaded === true

  return (
    <SettingsCard
      icon={<Cpu className="size-4" />}
      title={name}
      description={`The ${name} server used by the ${name} provider.`}
    >
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-4 rounded-md border p-3">
          <div className="text-sm">
            {describeStrataStatus(name, status.data)}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-label={`Refresh ${name} status`}
              onClick={() => status.refetch()}
              disabled={status.isFetching}
            >
              {status.isFetching ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                load.mutate(undefined, {
                  onError: (error) =>
                    toast.error(`Load failed: ${error.message}`),
                })
              }
              disabled={busy || !status.data?.supported || loaded}
            >
              {load.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                'Load'
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                unload.mutate(undefined, {
                  onError: (error) =>
                    toast.error(`Unload failed: ${error.message}`),
                })
              }
              disabled={busy || !loaded}
            >
              {unload.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                'Unload now'
              )}
            </Button>
          </div>
        </div>
        <p className="text-muted-foreground text-xs">
          Keep-alive is controlled by {name}&apos;s idle unload setting
          (--idle-unload, or &quot;idle_unload_s&quot; in its config file).
          Without it, the model stays loaded until {name} closes.
        </p>
      </div>
    </SettingsCard>
  )
}

/** A site's own Shields settings in words: "Shields off", "Fingerprinting off, Cookies on". */
function describeShieldsSite(site: ShieldsSite): string {
  if (site.shields === false) return 'Shields off'
  const parts = SHIELDS_PROTECTIONS.filter(
    ({ key }) => site.protections[key] !== undefined,
  ).map(({ key }) => {
    const name = {
      ads: 'Ads',
      fingerprinting: 'Fingerprinting',
      cookies: 'Cookies',
      https: 'HTTPS',
    }[key]
    return `${name} ${site.protections[key] ? 'on' : 'off'}`
  })
  if (site.shields === true) parts.unshift('Shields on')
  return parts.join(', ')
}

/** Sumo: Shields, Google services, agent step budget, chat file links and the local llama runtime. */
export const AdvancedSettingsPage: FC = () => {
  const { settings, isLoading, update } = useAdvancedSettings()
  const providers = useProvidersQuery().data ?? []
  const llama = providers.find((provider) => provider.type === 'llama-cpp')
  const sumoRun = providers.find((provider) => provider.type === 'sumo-run')
  const strata = providers.find((provider) => provider.type === 'strata')
  const status = useLlamaStatus(llama?.baseUrl)
  const unload = useUnloadLlama(llama?.baseUrl, llama?.modelId)
  const shields = useShieldsEnabled()
  const setShields = useSetShieldsEnabled()
  const shieldsSites = useShieldsSites()
  const resetShieldsSite = useResetShieldsSite()
  const shieldsDefaults = useShieldsDefaults()
  const setShieldsDefault = useSetShieldsDefault()
  const componentUpdates = useComponentUpdatesEnabled()
  const automationTabLimit = useAutomationTabLimitEnabled()
  const setAutomationTabLimit = useSetAutomationTabLimitEnabled()
  const setComponentUpdates = useSetComponentUpdatesEnabled()
  const closeWarning = useCloseWarningEnabled()
  const setCloseWarning = useSetCloseWarningEnabled()
  const highlight = new URLSearchParams(useLocation().search).get('highlight')

  useEffect(() => {
    if (isLoading || !highlight) return
    document.getElementById(highlight)?.scrollIntoView({ block: 'center' })
  }, [isLoading, highlight])

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const siteEntries = shieldsSites.data ?? []
  const shieldsOn = shields.data ?? true

  const handleUnload = () =>
    unload.mutate(undefined, {
      onError: (error) => toast.error(`Unload failed: ${error.message}`),
    })

  return (
    <div className="fade-in slide-in-from-bottom-5 animate-in space-y-6 duration-500">
      <div className="rounded-xl border border-border bg-card p-6 shadow-sm transition-all hover:shadow-md">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-blue)]/10">
            <SlidersHorizontal className="h-6 w-6 text-[var(--accent-blue)]" />
          </div>
          <div className="flex-1">
            <h2 className="mb-1 font-semibold text-xl">Advanced</h2>
            <p className="text-muted-foreground text-sm">
              Shields, Google services, the agent loop, chat rendering and the
              local llama runtime
            </p>
          </div>
        </div>
      </div>

      <SettingsCard
        id={SHIELDS_ANCHOR}
        highlighted={highlight === SHIELDS_ANCHOR}
        icon={<Shield className="size-4" />}
        title="Shields"
        description="Built-in ad and tracker blocking, including YouTube video ads. No extension needed."
      >
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="shields-enabled">Shields</Label>
            <p className="text-muted-foreground text-xs">
              The default for every site. Changes apply immediately. Local
              services (localhost and your network) are never blocked.
            </p>
          </div>
          <Switch
            id="shields-enabled"
            checked={shieldsOn}
            disabled={shields.isLoading || setShields.isPending}
            onCheckedChange={(checked) =>
              setShields.mutate(checked, {
                onError: (error) =>
                  toast.error(`Shields setting failed: ${error.message}`),
              })
            }
          />
        </div>
        <div className="mt-4 space-y-3 border-border border-t pt-4">
          {SHIELDS_PROTECTIONS.map(({ key, label }) => {
            const id = `shields-default-${key}`
            // Cookies is Chromium's own setting: it holds with Shields off too.
            const off = !shieldsOn && key !== 'cookies'
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-4"
              >
                <Label
                  htmlFor={id}
                  className={off ? 'text-muted-foreground' : undefined}
                >
                  {label}
                </Label>
                <Switch
                  id={id}
                  checked={!off && (shieldsDefaults.data?.[key] ?? true)}
                  disabled={
                    off ||
                    shieldsDefaults.isLoading ||
                    setShieldsDefault.isPending
                  }
                  onCheckedChange={(on) =>
                    setShieldsDefault.mutate(
                      { key, on },
                      {
                        onError: (error) =>
                          toast.error(
                            `Shields setting failed: ${error.message}`,
                          ),
                      },
                    )
                  }
                />
              </div>
            )
          })}
          <p className="text-muted-foreground text-xs">
            To change the settings for one site, use the Shields button in the
            address bar.
          </p>
        </div>
        {siteEntries.length > 0 && (
          <div className="mt-4 space-y-2 border-border border-t pt-4">
            <Label>Sites with custom settings</Label>
            <ul className="space-y-2">
              {siteEntries.map((site) => (
                <li
                  key={site.host}
                  className="flex items-center justify-between gap-4 text-sm"
                >
                  <span className="truncate">{site.host}</span>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-muted-foreground text-xs">
                      {describeShieldsSite(site)}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={resetShieldsSite.isPending}
                      onClick={() =>
                        resetShieldsSite.mutate(site.host, {
                          onError: (error) =>
                            toast.error(
                              `Shields setting failed: ${error.message}`,
                            ),
                        })
                      }
                    >
                      Reset
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </SettingsCard>

      <TorBridgesCard highlighted={highlight === TOR_ANCHOR} />

      <SettingsCard
        id={COMPONENT_UPDATES_ANCHOR}
        highlighted={highlight === COMPONENT_UPDATES_ANCHOR}
        icon={<CloudDownload className="size-4" />}
        title="Google services"
        description="Sumo contacts no Google service by default: no Safe Browsing lookups, usage statistics, sign-in, push messaging or translation."
      >
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="component-updates-enabled">
              Google component updates
            </Label>
            <p className="text-muted-foreground text-xs">
              Downloads Widevine DRM (Netflix, Spotify, Disney+ and other
              protected video) and Chromium's security lists, such as revoked
              certificates, from Google's update servers. Takes effect without a
              restart. Widevine is installed within about a minute; then reload
              the page.
            </p>
          </div>
          <Switch
            id="component-updates-enabled"
            checked={componentUpdates.data ?? false}
            disabled={
              componentUpdates.isLoading || setComponentUpdates.isPending
            }
            onCheckedChange={(checked) =>
              setComponentUpdates.mutate(checked, {
                onError: (error) =>
                  toast.error(
                    `Google component updates setting failed: ${error.message}`,
                  ),
              })
            }
          />
        </div>
      </SettingsCard>

      <SettingsCard
        icon={<AppWindow className="size-4" />}
        title="Automation"
        description="AI agents, scripts and tools that drive Sumo over its DevTools (CDP) port, Sumo's own agent included."
      >
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="automation-tab-limit-enabled">
              Limit tabs opened by automation
            </Label>
            <p className="text-muted-foreground text-xs">
              Automation may open up to 5 tabs every 10 seconds, which prevents
              a faulty script or agent from exhausting memory. Tabs you open
              yourself are never limited. Turn this off only if a tool you trust
              needs more.
            </p>
          </div>
          <Switch
            id="automation-tab-limit-enabled"
            checked={automationTabLimit.data ?? true}
            disabled={
              automationTabLimit.isLoading || setAutomationTabLimit.isPending
            }
            onCheckedChange={(checked) =>
              setAutomationTabLimit.mutate(checked, {
                onError: (error) =>
                  toast.error(
                    `Automation tab limit setting failed: ${error.message}`,
                  ),
              })
            }
          />
        </div>
      </SettingsCard>

      <SumoNoticesCard highlighted={highlight === SUMO_NOTICES_ANCHOR} />

      <SumoLinkCard
        highlighted={isLinkHighlight(highlight)}
        trayHighlighted={highlight === SUMO_LINK_TRAY_ANCHOR}
      />

      <WhatsNewCard />

      <SettingsCard
        icon={<AppWindow className="size-4" />}
        title="Closing windows"
        description="What Sumo does when you close a window that has several tabs open."
      >
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="close-warning-enabled">
              Ask before closing a window with several tabs
            </Label>
            <p className="text-muted-foreground text-xs">
              Sumo asks for confirmation before closing a window with 2 or more
              tabs. Selecting &quot;Don&apos;t ask me again&quot; in that dialog
              turns this setting off.
            </p>
          </div>
          <Switch
            id="close-warning-enabled"
            checked={closeWarning.data ?? true}
            disabled={closeWarning.isLoading || setCloseWarning.isPending}
            onCheckedChange={(checked) =>
              setCloseWarning.mutate(checked, {
                onError: (error) =>
                  toast.error(`Close warning setting failed: ${error.message}`),
              })
            }
          />
        </div>
      </SettingsCard>

      <SettingsCard
        icon={<Zap className="size-4" />}
        title="Agent"
        description="The number of tool steps the agent can take in each round. Longer tasks continue for up to 5 rounds, or until you select Stop."
      >
        <div className="space-y-2">
          <Label htmlFor="max-steps">Max multi-step actions</Label>
          <Input
            id="max-steps"
            type="number"
            min={MAX_STEPS_BOUNDS.min}
            max={MAX_STEPS_BOUNDS.max}
            value={settings.maxSteps}
            className="w-32"
            onChange={(event) => {
              const n = parseWholeNumber(event.target.value)
              if (n === null) return
              update({
                maxSteps: Math.max(
                  MAX_STEPS_BOUNDS.min,
                  Math.min(MAX_STEPS_BOUNDS.max, n),
                ),
              })
            }}
          />
          <p className="text-muted-foreground text-xs">
            {MAX_STEPS_BOUNDS.min} to {MAX_STEPS_BOUNDS.max}. Applies to new
            conversations. Lower values stop runaway loops sooner.
          </p>
        </div>
      </SettingsCard>

      <SettingsCard
        icon={<MessageSquare className="size-4" />}
        title="Chat"
        description="How agent replies are rendered."
      >
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="file-links">Enable file links</Label>
              <p className="text-muted-foreground text-xs">
                Show local file paths in replies as links. Web pages, images,
                PDFs and text files open in a tab. Other files are shown in your
                file manager.
              </p>
            </div>
            <Switch
              id="file-links"
              checked={settings.fileLinks}
              onCheckedChange={(checked) => update({ fileLinks: checked })}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="live-context">Show live context</Label>
              <p className="text-muted-foreground text-xs">
                Shows under each reply how much of the model's context this chat
                uses, for example "Context 41,230 / 262,144 tokens (16%)".
              </p>
            </div>
            <Switch
              id="live-context"
              checked={settings.showLiveContext}
              onCheckedChange={(checked) =>
                update({ showLiveContext: checked })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="nerd-mode">Nerd mode</Label>
              <p className="text-muted-foreground text-xs">
                Show full run details: each step with its time and token count,
                and every tool call expanded with its script, input and output.
              </p>
            </div>
            <Switch
              id="nerd-mode"
              checked={settings.nerdMode}
              onCheckedChange={(checked) => update({ nerdMode: checked })}
            />
          </div>
        </div>
      </SettingsCard>

      <SettingsCard
        icon={<Cpu className="size-4" />}
        id={KEEP_WARM_ANCHOR}
        highlighted={highlight === KEEP_WARM_ANCHOR}
        title="Local llama runtime"
        description="The on-demand llama.cpp model used by the llama.cpp provider."
      >
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4 rounded-md border p-3">
            <div className="text-sm">{describeStatus(status.data)}</div>
            <div className="flex shrink-0 gap-2">
              <Button
                variant="outline"
                size="sm"
                aria-label="Refresh status"
                onClick={() => status.refetch()}
                disabled={status.isFetching}
              >
                {status.isFetching ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RefreshCw className="size-4" />
                )}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleUnload}
                disabled={unload.isPending || !status.data?.loaded_model}
              >
                {unload.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  'Unload now'
                )}
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <KeepWarmChoice />
            <IdleMinutesField />
          </div>
        </div>
      </SettingsCard>

      {sumoRun && (
        <StrataRuntimeCard name="SumoServe" baseUrl={sumoRun.baseUrl} />
      )}
      {strata && <StrataRuntimeCard name="Strata" baseUrl={strata.baseUrl} />}
    </div>
  )
}
