import { Info } from 'lucide-react'
import type { FC, ReactNode } from 'react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

/**
 * Sumo: an ⓘ beside a field's title; its help shows on hover or focus, so the
 * form keeps one line per title and one per input.
 */
export const InfoTip: FC<{ label: string; children: ReactNode }> = ({
  label,
  children,
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <button
        type="button"
        aria-label={label}
        className="text-muted-foreground hover:text-foreground"
      >
        <Info className="size-3.5" />
      </button>
    </TooltipTrigger>
    <TooltipContent className="max-w-xs">{children}</TooltipContent>
  </Tooltip>
)
