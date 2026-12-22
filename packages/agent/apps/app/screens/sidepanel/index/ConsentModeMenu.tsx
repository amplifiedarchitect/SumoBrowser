/**
 * Sumo: the assistant's Manual / Auto / Social media switch in
 * the chat footer, like Claude Code's modes. Manual shows the per-site OK
 * cards; Auto never asks and refuses steps only a page asked for; Social media
 * decides like Auto and acts only with a person's clicks, typing and
 * screenshots, never a script or a command (the server's consent/policy.ts
 * and consent/social.ts decide; this only shows and picks).
 */
import { Check, ChevronDown, Hand, MousePointerClick, Zap } from 'lucide-react'
import { type ComponentProps, type FC, forwardRef, useState } from 'react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import type { ConsentMode } from '@/lib/advanced-settings/advancedSettingsStorage'
import { cn } from '@/lib/utils'

export const CONSENT_MODES: ReadonlyArray<{
  mode: ConsentMode
  label: string
  hint: string
  Icon: typeof Hand
}> = [
  {
    mode: 'manual',
    label: 'Manual',
    hint: 'Asks before typing or taking action on a site.',
    Icon: Hand,
  },
  {
    mode: 'social',
    label: 'Social media',
    hint: 'Like Auto, but limited to human-style clicks, typing and screenshots. Never runs scripts or commands.',
    Icon: MousePointerClick,
  },
  {
    mode: 'auto',
    label: 'Auto',
    hint: 'Completes your request without asking. Blocks actions requested only by a web page.',
    Icon: Zap,
  },
]

const choiceOf = (mode: ConsentMode) =>
  CONSENT_MODES.find((choice) => choice.mode === mode) ?? CONSENT_MODES[0]

/** The footer button: its icon and the mode's name, like its neighbours. */
export const ConsentModeButton = forwardRef<
  HTMLButtonElement,
  { mode: ConsentMode } & ComponentProps<'button'>
>(({ mode, className, ...props }, ref) => {
  const { label, hint, Icon } = choiceOf(mode)
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'flex cursor-pointer items-center gap-1 rounded-lg p-1.5 transition-colors hover:bg-muted/50 data-[state=open]:bg-accent',
        mode !== 'manual'
          ? 'text-foreground'
          : 'text-muted-foreground hover:text-foreground',
        className,
      )}
      title={`${label}: ${hint}`}
      data-consent-mode={mode}
      {...props}
    >
      <Icon className="h-4 w-4" />
      <span className="font-medium text-xs">{label}</span>
      <ChevronDown className="h-3 w-3" />
    </button>
  )
})
ConsentModeButton.displayName = 'ConsentModeButton'

/** The menu of modes, one line each. */
export const ConsentModeOptions: FC<{
  mode: ConsentMode
  onChoose: (mode: ConsentMode) => void
}> = ({ mode, onChoose }) => (
  <div role="menu" aria-label="Assistant mode" className="p-1">
    {CONSENT_MODES.map(({ mode: option, label, hint, Icon }) => (
      <button
        key={option}
        type="button"
        role="menuitemradio"
        aria-checked={option === mode}
        onClick={() => onChoose(option)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-sm px-3 py-2 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <span className="block font-medium text-sm">{label}</span>
          <span className="block text-muted-foreground text-xs">{hint}</span>
        </div>
        {option === mode && (
          <Check className="h-4 w-4 shrink-0 text-[var(--accent-blue)]" />
        )}
      </button>
    ))}
  </div>
)

export const ConsentModeMenu: FC<{
  mode: ConsentMode
  onChange: (mode: ConsentMode) => void
  side?: 'top' | 'bottom'
}> = ({ mode, onChange, side = 'top' }) => {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ConsentModeButton mode={mode} />
      </PopoverTrigger>
      <PopoverContent side={side} align="start" className="w-72 p-0">
        <ConsentModeOptions
          mode={mode}
          onChoose={(next) => {
            setOpen(false)
            if (next !== mode) onChange(next)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
