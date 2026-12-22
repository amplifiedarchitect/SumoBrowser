import { Globe } from 'lucide-react'
import { type FC, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { SettingsCard } from './SettingsCard'
import {
  bridgeLines,
  TOR_BRIDGE_MODES,
  type TorBridgeMode,
  useSetTorBridges,
  useTorBridges,
} from './tor-bridges.hooks'

/** The browser links here: #/settings/advanced?highlight=tor (the Tor new tab page). */
export const TOR_ANCHOR = 'tor'

/** Tor windows' bridges, for places that block Tor. */
export const TorBridgesCard: FC<{ highlighted?: boolean }> = ({
  highlighted,
}) => {
  const bridges = useTorBridges()
  const setBridges = useSetTorBridges()
  const [mode, setMode] = useState<TorBridgeMode>('off')
  const [custom, setCustom] = useState('')

  useEffect(() => {
    if (!bridges.data) return
    setMode(bridges.data.mode)
    setCustom(bridges.data.custom)
  }, [bridges.data])

  const save = (next: { mode: TorBridgeMode; custom: string }) =>
    setBridges.mutate(next, {
      onSuccess: () =>
        toast.success('Saved. Applies to the next Tor window you open.'),
      onError: (error) =>
        toast.error(`Tor bridges setting failed: ${error.message}`),
    })

  const busy = bridges.isLoading || setBridges.isPending
  const lines = bridgeLines(custom).length

  return (
    <SettingsCard
      id={TOR_ANCHOR}
      highlighted={highlighted}
      icon={<Globe className="size-4" />}
      title="Tor"
      description="Tor windows: Sumo menu, New Incognito window with Tor. Use bridges where Tor is blocked."
    >
      <div className="grid gap-2">
        <Label htmlFor="tor-bridges">Use bridges</Label>
        <Select
          value={mode}
          disabled={busy}
          onValueChange={(value) => {
            const next = value as TorBridgeMode
            setMode(next)
            // "My own lines" waits for its lines and the Save button.
            if (next !== 'custom') save({ mode: next, custom })
          }}
        >
          <SelectTrigger id="tor-bridges" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TOR_BRIDGE_MODES.map(({ key, label }) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">
          Built-in obfs4 and Snowflake come with Sumo&apos;s Tor. Connections
          through a bridge take longer. Changes apply the next time Tor starts,
          after all Tor windows are closed.
        </p>
      </div>
      {mode === 'custom' && (
        <div className="mt-4 grid gap-2 border-border border-t pt-4">
          <Label htmlFor="tor-custom-bridges">Bridge lines</Label>
          <Textarea
            id="tor-custom-bridges"
            rows={4}
            spellCheck={false}
            className="font-mono text-xs"
            placeholder="obfs4 192.0.2.10:443 FINGERPRINT cert=... iat-mode=0"
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
          />
          <div className="flex items-center justify-between gap-4">
            <p className="text-muted-foreground text-xs">
              Enter one per line, from bridges.torproject.org or a source you
              trust. Supports obfs4, Snowflake, meek and WebTunnel.
            </p>
            <Button
              size="sm"
              disabled={busy || lines === 0}
              onClick={() => save({ mode: 'custom', custom })}
            >
              Save
            </Button>
          </div>
        </div>
      )}
    </SettingsCard>
  )
}
