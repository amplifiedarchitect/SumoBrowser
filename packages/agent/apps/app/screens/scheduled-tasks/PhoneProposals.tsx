/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: tasks a paired phone proposed, and changes it asks for
 * to a task. Nothing runs or changes until the person at the PC opens one in
 * the usual task dialog and saves it.
 */

import { Smartphone } from 'lucide-react'
import type { FC } from 'react'
import { Button } from '@/components/ui/button'
import type { PhoneProposal } from '@/modules/schedules/phone-schedules'

export function describeProposalSchedule(p: PhoneProposal): string {
  if (p.scheduleType === 'daily') return `Daily at ${p.scheduleTime ?? '09:00'}`
  const n = p.scheduleInterval ?? 1
  const unit = p.scheduleType === 'hourly' ? 'hour' : 'minute'
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`
}

export const PhoneProposals: FC<{
  proposals: PhoneProposal[]
  /** The tasks on this PC, to name the one a change is for. */
  jobNames?: Record<string, string>
  onReview: (proposal: PhoneProposal) => void
  onDecline: (proposal: PhoneProposal) => void
  busy?: boolean
}> = ({ proposals, jobNames = {}, onReview, onDecline, busy }) => {
  if (proposals.length === 0) return null
  return (
    <div
      className="mb-4 rounded-xl border border-[var(--accent-blue)]/50 bg-card p-4 shadow-sm"
      data-testid="phone-proposals"
    >
      <div className="mb-3 flex items-center gap-2 font-semibold text-sm">
        <Smartphone aria-hidden className="size-4" />
        From your phone
      </div>
      <p className="mb-3 text-muted-foreground text-xs">
        Requested from your phone. Nothing runs or changes on this computer
        until you review and save it.
      </p>
      <ul className="space-y-2">
        {proposals.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-3 rounded-lg border border-border bg-background p-3"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-sm">
                {p.editsJobId
                  ? `Change "${jobNames[p.editsJobId] ?? p.name}"`
                  : p.name}
              </div>
              <div className="line-clamp-1 text-muted-foreground text-xs">
                {describeProposalSchedule(p)} · "{p.query}"
              </div>
            </div>
            <Button size="sm" disabled={busy} onClick={() => onReview(p)}>
              Review
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onDecline(p)}
            >
              Decline
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
