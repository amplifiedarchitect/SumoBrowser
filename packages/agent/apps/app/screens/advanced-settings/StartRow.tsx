import type { FC } from 'react'
import { toast } from 'sonner'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { WINDOWS_STARTUP_APPS } from './sumo-link.helpers'
import {
  useLinkStartAtLogin,
  useLinkStartBlocked,
  useLinkTrayOnClose,
  useSetLinkStartAtLogin,
} from './sumo-link.hooks'

/** Explains the start switch. */
export const SUMO_LINK_START_TIP =
  'Sumo starts in the tray, so your phone can reach this computer after a restart.'
export const SUMO_LINK_START_TIP_MAC =
  'Sumo starts with no window, so your phone can reach this Mac after a restart.'

/** Start Sumo with the computer; shown while SumoLink and its tray setting (a Mac has none) are on. */
export const StartRow: FC<{ isMac?: boolean }> = ({ isMac }) => {
  const tray = useLinkTrayOnClose()
  const start = useLinkStartAtLogin()
  const blocked = useLinkStartBlocked()
  const setStart = useSetLinkStartAtLogin()
  if (tray.data === false && !isMac) return null
  const isBlocked = start.data !== false && blocked.data === true

  return (
    <div className="flex items-center justify-between gap-4 rounded-lg">
      <div className="space-y-0.5">
        <Label htmlFor="sumo-link-start-switch">
          Start Sumo when this computer starts
        </Label>
        <p className="text-muted-foreground text-xs">
          {isMac ? SUMO_LINK_START_TIP_MAC : SUMO_LINK_START_TIP}
        </p>
        {isBlocked && (
          <p className="text-xs" data-testid="sumo-link-start-blocked">
            Sumo is turned off in Windows startup apps.{' '}
            <a
              className="text-[var(--accent-blue)] hover:underline"
              href={WINDOWS_STARTUP_APPS}
            >
              Open Windows settings
            </a>
            .
          </p>
        )}
      </div>
      <Switch
        id="sumo-link-start-switch"
        checked={start.data !== false && !isBlocked}
        disabled={start.isLoading || setStart.isPending}
        onCheckedChange={(checked) =>
          setStart.mutate(checked, {
            onError: (error) =>
              toast.error(`Start setting failed: ${error.message}`),
          })
        }
      />
    </div>
  )
}
