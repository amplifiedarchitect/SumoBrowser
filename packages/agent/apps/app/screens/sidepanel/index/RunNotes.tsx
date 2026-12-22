/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: what a running turn tells the user in the chat.
 * - A message sent during the run: queued, then "received at step N".
 * - A run silent for a long time: "no activity at step N" with Keep waiting
 *   or Stop and try again. The run is never dropped for it.
 * - A mid-run message that reads as a change of course: confirm it first.
 */

import { Check, Clock, CornerDownRight, Hourglass } from 'lucide-react'
import { createContext, type FC, useContext, useState } from 'react'
import { Button } from '@/components/ui/button'

/** What the chat around the messages can do for a stuck run. */
export const RunControlsContext = createContext<{
  stopAndRetry?: () => void
}>({})

export const SteerNoteRow: FC<{
  text: string
  intent: 'add' | 'pivot'
  status: 'queued' | 'delivered'
  step?: number
}> = ({ text, intent, status, step }) => (
  <div className="my-1 flex flex-col gap-1 rounded-xl border border-border/50 bg-muted/50 px-3 py-2 text-xs">
    <div className="flex items-start gap-2">
      <CornerDownRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="whitespace-pre-wrap break-words text-foreground">
        {text}
      </span>
    </div>
    <div className="flex items-center gap-1.5 pl-5 text-[11px] text-muted-foreground">
      {status === 'delivered' ? (
        <>
          <Check className="h-3 w-3 text-[var(--accent-blue)]" />
          {intent === 'pivot'
            ? 'New direction received by the agent'
            : 'Received by the agent'}
          {step !== undefined ? ` at step ${step + 1}` : ''}
        </>
      ) : (
        <>
          <Clock className="h-3 w-3" />
          Sent to the agent. It will be read at the next step.
        </>
      )}
    </div>
  </div>
)

function minutes(ms: number): string {
  const value = Math.max(1, Math.round(ms / 60_000))
  return `${value} min`
}

export const StuckNotice: FC<{
  step: number
  tool?: string
  silentMs: number
}> = ({ step, tool, silentMs }) => {
  const { stopAndRetry } = useContext(RunControlsContext)
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null
  const where = tool ? ` in ${tool}` : ''
  return (
    <div className="my-2 flex flex-col gap-2 rounded-xl border border-border/50 bg-muted/50 px-3 py-2 text-xs">
      <div className="flex items-start gap-2 text-foreground">
        <Hourglass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span>
          No activity for {minutes(silentMs)} at step {step + 1}
          {where}. A local model reading a long page can take this long. Keep
          waiting, or stop and continue from the last completed step?
        </span>
      </div>
      <div className="flex gap-2 pl-5">
        <Button variant="outline" size="sm" onClick={() => setDismissed(true)}>
          Keep waiting
        </Button>
        {stopAndRetry && (
          <Button variant="outline" size="sm" onClick={stopAndRetry}>
            Stop and continue
          </Button>
        )}
      </div>
    </div>
  )
}

export const PivotConfirm: FC<{
  text: string
  onChoose: (choice: 'pivot' | 'add' | 'cancel') => void
}> = ({ text, onChoose }) => (
  <div className="mx-4 flex flex-col gap-2 rounded-xl border border-border/50 bg-muted/50 px-3 py-2 text-xs">
    <span className="font-medium text-foreground text-sm">
      Change the agent's direction?
    </span>
    <span className="whitespace-pre-wrap break-words text-muted-foreground">
      "{text}"
    </span>
    <span className="text-muted-foreground">
      The agent is still working. Change direction replaces its current
      approach. Add as detail keeps the task and includes this information.
    </span>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" onClick={() => onChoose('pivot')}>
        {' '}
        Change direction{' '}
      </Button>
      <Button variant="outline" size="sm" onClick={() => onChoose('add')}>
        {' '}
        Add as detail{' '}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => onChoose('cancel')}>
        Cancel
      </Button>
    </div>
  </div>
)
