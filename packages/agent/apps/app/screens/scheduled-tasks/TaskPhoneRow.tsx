/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: under each scheduled task, its newest run's ready /
 * answered state (the same the phone shows) and its notification settings.
 */

import { Bell, Check } from 'lucide-react'
import type { FC } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  describeRun,
  type InboxTask,
  type NotifyChannel,
  type NotifySetting,
  useAnswerRun,
  useScheduleInbox,
  useSetNotify,
} from '@/modules/schedules/phone-schedules'

const CHANNELS: Array<{ value: NotifyChannel; label: string }> = [
  { value: 'both', label: 'Phone and this computer' },
  { value: 'phone', label: 'Phone only' },
  { value: 'desktop', label: 'This computer only' },
]

const REMINDERS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'No reminder' },
  { value: 15, label: 'Remind after 15 min' },
  { value: 60, label: 'Remind after 1 hour' },
  { value: 240, label: 'Remind after 4 hours' },
]

export const TaskPhoneRowView: FC<{
  task: InboxTask
  onNotify: (setting: NotifySetting) => void
  onSeen: (runId: string) => void
  busy?: boolean
}> = ({ task, onNotify, onSeen, busy }) => {
  const { notify, lastRun } = task
  const status = describeRun(lastRun)
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
      {status && (
        <span className="flex items-center gap-1" data-testid="task-run-state">
          {lastRun?.answer && <Check aria-hidden className="size-3" />}
          {status}
        </span>
      )}
      {lastRun?.ready && !lastRun.answer && (
        <Button
          variant="outline"
          size="sm"
          className="h-6 px-2 text-xs"
          disabled={busy}
          onClick={() => onSeen(lastRun.runId)}
        >
          Mark seen
        </Button>
      )}
      <span className="flex items-center gap-1.5">
        <Bell aria-hidden className="size-3" />
        <Switch
          checked={notify.enabled}
          disabled={busy}
          aria-label="Notify when a run is ready"
          onCheckedChange={(enabled) => onNotify({ ...notify, enabled })}
        />
      </span>
      {notify.enabled && (
        <>
          <Select
            value={notify.channel}
            disabled={busy}
            onValueChange={(channel) =>
              onNotify({ ...notify, channel: channel as NotifyChannel })
            }
          >
            <SelectTrigger size="sm" className="h-6 text-xs" aria-label="Where">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHANNELS.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={String(notify.remindAfterMinutes)}
            disabled={busy}
            onValueChange={(minutes) =>
              onNotify({ ...notify, remindAfterMinutes: Number(minutes) })
            }
          >
            <SelectTrigger
              size="sm"
              className="h-6 text-xs"
              aria-label="Reminder"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REMINDERS.map((r) => (
                <SelectItem key={r.value} value={String(r.value)}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      )}
    </div>
  )
}

export const TaskPhoneRow: FC<{ jobId: string }> = ({ jobId }) => {
  const inbox = useScheduleInbox()
  const setNotify = useSetNotify()
  const answer = useAnswerRun()
  const task = inbox.data?.find((t) => t.id === jobId)
  if (!task) return null
  return (
    <TaskPhoneRowView
      task={task}
      busy={setNotify.isPending || answer.isPending}
      onNotify={(setting) =>
        setNotify.mutate(
          { jobId, setting },
          {
            onError: (e) =>
              toast.error(`Notification setting failed: ${e.message}`),
          },
        )
      }
      onSeen={(runId) =>
        answer.mutate(
          { runId, choice: 'seen' },
          {
            onError: (e) =>
              toast.error(`Could not update the task: ${e.message}`),
          },
        )
      }
    />
  )
}
