import { LLAMA_KEEP_ALIVE_DEFAULTS } from '@sumo/shared/constants/limits'
import type { LlamaKeepAlive } from '@sumo/shared/schemas/llm'
import type { FC } from 'react'
import { InfoTip } from '@/components/ui/info-tip'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useAdvancedSettings } from '@/lib/advanced-settings/advancedSettingsStorage'

/** The Advanced settings card that holds Keep warm: #/settings/advanced?highlight=keep-warm */
export const KEEP_WARM_ANCHOR = 'keep-warm'

/** The extension page with Keep warm, ringed and in view (the slow-load tip links here). */
export function keepWarmSettingsPath(): string {
  return `app.html#/settings/advanced?highlight=${KEEP_WARM_ANCHOR}`
}

export const KEEP_WARM_CHOICES: Array<{
  value: LlamaKeepAlive
  label: string
}> = [
  { value: 'session', label: 'Session' },
  { value: 'turn', label: 'Per turn' },
  { value: 'forever', label: 'Always loaded' },
]

export const KEEP_WARM_TIP =
  'Reduces load times between messages by keeping the model loaded. Session: until the idle minutes pass. Per turn: unloads after each reply. Always loaded: until Sumo closes.'

export const IDLE_MINUTES_TIP = `Unloads the model after this many minutes without a message (${LLAMA_KEEP_ALIVE_DEFAULTS.MIN_IDLE_MINUTES} or more).`

function parseWholeNumber(value: string): number | null {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : null
}

interface KeepWarmProps {
  idPrefix?: string
  /** Title Case titles, as the model dialog writes them. */
  titleCase?: boolean
}

/** A field's title with its ⓘ, one line high. */
const TitleWithTip: FC<{ htmlFor: string; title: string; tip: string }> = ({
  htmlFor,
  title,
  tip,
}) => (
  <div className="flex items-center gap-1.5">
    <Label htmlFor={htmlFor}>{title}</Label>
    <InfoTip label={`About ${title}`}>{tip}</InfoTip>
  </div>
)

/**
 * Sumo: how long the local model stays loaded between messages, for the
 * llama.cpp model manager. One setting (Advanced settings storage), shown on
 * the Advanced page and in the llama.cpp / Strata model dialog.
 */
export const KeepWarmChoice: FC<KeepWarmProps> = ({
  idPrefix = 'llama',
  titleCase = false,
}) => {
  const { settings, update } = useAdvancedSettings()
  const id = `${idPrefix}-keep-alive`
  return (
    <div className="grid gap-2">
      <TitleWithTip
        htmlFor={id}
        title={titleCase ? 'Keep Warm' : 'Keep warm'}
        tip={KEEP_WARM_TIP}
      />
      <Select
        value={settings.llamaKeepAlive}
        onValueChange={(value) =>
          update({ llamaKeepAlive: value as LlamaKeepAlive })
        }
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {KEEP_WARM_CHOICES.map((choice) => (
            <SelectItem key={choice.value} value={choice.value}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Idle minutes before unload: only for Session (nothing otherwise). */
export const IdleMinutesField: FC<KeepWarmProps> = ({
  idPrefix = 'llama',
  titleCase = false,
}) => {
  const { settings, update } = useAdvancedSettings()
  if (settings.llamaKeepAlive !== 'session') return null
  const id = `${idPrefix}-idle-minutes`
  return (
    <div className="grid gap-2">
      <TitleWithTip
        htmlFor={id}
        title={
          titleCase
            ? 'Idle Minutes Before Unload'
            : 'Idle minutes before unload'
        }
        tip={IDLE_MINUTES_TIP}
      />
      <Input
        id={id}
        type="number"
        min={LLAMA_KEEP_ALIVE_DEFAULTS.MIN_IDLE_MINUTES}
        value={settings.llamaIdleMinutes}
        onChange={(event) => {
          const n = parseWholeNumber(event.target.value)
          if (n === null) return
          update({
            llamaIdleMinutes: Math.max(
              LLAMA_KEEP_ALIVE_DEFAULTS.MIN_IDLE_MINUTES,
              n,
            ),
          })
        }}
      />
    </div>
  )
}
