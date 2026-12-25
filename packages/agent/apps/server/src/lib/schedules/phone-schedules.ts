/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: scheduled tasks between the PC and a paired phone.
 *
 * - A phone PROPOSES a task, or a change to one; it runs (or changes) only
 *   after the person at the PC confirms it in the same dialog as a task made
 *   on the PC (the PC is the runner, and a phone, or one in a thief's hands,
 *   never starts or changes work on the PC alone).
 * - Each task has notification settings: on/off, where (phone, this computer,
 *   both) and a reminder after N minutes while a finished run is unanswered.
 * - Each finished run is READY: the phone's list shows it with a checkbox, and
 *   the answer (approved / seen) shows on both.
 *
 * Kept as one small JSON file beside the database (the jobs and runs stay in
 * their tables); writes go one at a time.
 */

import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ScheduledJobRunRow } from '../db/schema/scheduled-job-runs'
import type { ScheduledJobRow } from '../db/schema/scheduled-jobs'
import { getSumoDir } from '../sumo-dir'

export type ScheduleType = 'daily' | 'hourly' | 'minutes'

export interface ScheduleProposal {
  id: string
  deviceId: string
  name: string
  query: string
  scheduleType: ScheduleType
  scheduleTime: string | null
  scheduleInterval: number | null
  createdAt: number
  status: 'waiting' | 'confirmed' | 'declined'
  /** The task this proposal changes (an edit from the phone); null = a new task. */
  editsJobId: string | null
  /** The task the PC made or changed from it, once confirmed. */
  jobId: string | null
  decidedAt: number | null
}

export type NotifyChannel = 'phone' | 'desktop' | 'both'

export interface NotifySetting {
  enabled: boolean
  channel: NotifyChannel
  /** Remind again this many minutes after a run is ready and unanswered; 0 = never. */
  remindAfterMinutes: number
}

export interface RunAnswer {
  choice: 'approved' | 'seen'
  deviceId: string | null
  at: number
}

interface State {
  proposals: ScheduleProposal[]
  notify: Record<string, NotifySetting>
  answers: Record<string, RunAnswer>
}

export const DEFAULT_NOTIFY: NotifySetting = {
  enabled: true,
  channel: 'both',
  remindAfterMinutes: 0,
}

const MAX_WAITING_PER_PHONE = 20
const MAX_PROPOSALS = 200
const MAX_ANSWERS = 500

export function phoneSchedulesFile(dir: string = getSumoDir()): string {
  return join(dir, 'phone-schedules.json')
}

export interface ProposalInput {
  name: string
  query: string
  scheduleType: ScheduleType
  scheduleTime?: string | null
  scheduleInterval?: number | null
  /** An edit of this existing task, not a new one. */
  editsJobId?: string | null
}

/** A run as both screens show it: ready once it finished, with any answer. */
export interface InboxRun {
  runId: string
  status: ScheduledJobRunRow['status']
  startedAt: number
  completedAt: number | null
  ready: boolean
  summary: string | null
  answer: RunAnswer | null
  /** When the phone should remind again, while unanswered; null = no reminder. */
  remindAt: number | null
}

export interface InboxTask {
  id: string
  name: string
  /** The prompt, so the phone can open the task to change it. */
  query: string
  scheduleType: ScheduleType
  scheduleTime: string | null
  scheduleInterval: number | null
  enabled: boolean
  notify: NotifySetting
  lastRun: InboxRun | null
}

function summaryOf(run: ScheduledJobRunRow): string | null {
  const text = (run.finalResult ?? run.result ?? run.error ?? '').trim()
  if (!text) return null
  return text.length > 280 ? `${text.slice(0, 279)}…` : text
}

export class PhoneSchedules {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly file: () => string = phoneSchedulesFile) {}

  private async read(): Promise<State> {
    try {
      const raw = JSON.parse(
        await readFile(this.file(), 'utf8'),
      ) as Partial<State>
      return {
        proposals: Array.isArray(raw.proposals) ? raw.proposals : [],
        notify: raw.notify && typeof raw.notify === 'object' ? raw.notify : {},
        answers:
          raw.answers && typeof raw.answers === 'object' ? raw.answers : {},
      }
    } catch {
      return { proposals: [], notify: {}, answers: {} }
    }
  }

  /** Read, change and write, one change at a time. */
  private change<T>(fn: (state: State) => T): Promise<T> {
    const next = this.queue.then(async () => {
      const state = await this.read()
      const out = fn(state)
      await writeFile(this.file(), JSON.stringify(state), { mode: 0o600 })
      return out
    })
    this.queue = next.catch(() => {})
    return next
  }

  async proposals(deviceId?: string): Promise<ScheduleProposal[]> {
    // Proposals stored before edits existed have no editsJobId.
    const proposals = (await this.read()).proposals.map((p) => ({
      ...p,
      editsJobId: p.editsJobId ?? null,
    }))
    return deviceId
      ? proposals.filter((p) => p.deviceId === deviceId)
      : proposals
  }

  propose(deviceId: string, input: ProposalInput): Promise<ScheduleProposal> {
    return this.change((state) => {
      const waiting = state.proposals.filter(
        (p) => p.deviceId === deviceId && p.status === 'waiting',
      )
      if (waiting.length >= MAX_WAITING_PER_PHONE) {
        throw new Error(
          'This phone has 20 tasks awaiting confirmation on the PC. Review those first.',
        )
      }
      const proposal: ScheduleProposal = {
        id: randomUUID(),
        deviceId,
        name: input.name,
        query: input.query,
        scheduleType: input.scheduleType,
        scheduleTime: input.scheduleTime ?? null,
        scheduleInterval: input.scheduleInterval ?? null,
        createdAt: Date.now(),
        status: 'waiting',
        editsJobId: input.editsJobId ?? null,
        jobId: null,
        decidedAt: null,
      }
      state.proposals = [...state.proposals, proposal].slice(-MAX_PROPOSALS)
      return proposal
    })
  }

  /** The PC's answer to a phone's task: confirmed (with the task it made or changed) or declined. */
  decide(
    id: string,
    choice: 'confirm' | 'decline',
    jobId?: string,
  ): Promise<ScheduleProposal | null> {
    return this.change((state) => {
      const p = state.proposals.find((each) => each.id === id)
      if (!p || p.status !== 'waiting') return null
      p.status = choice === 'confirm' ? 'confirmed' : 'declined'
      p.jobId = choice === 'confirm' ? (jobId ?? p.editsJobId ?? null) : null
      p.decidedAt = Date.now()
      return p
    })
  }

  /** A deleted task: its setting goes, and so do the changes to it that wait for the PC. */
  forget(jobId: string): Promise<void> {
    return this.change((state) => {
      delete state.notify[jobId]
      state.proposals = state.proposals.filter(
        (p) => p.editsJobId !== jobId || p.status !== 'waiting',
      )
    })
  }

  async notifyOf(jobId: string): Promise<NotifySetting> {
    return (await this.read()).notify[jobId] ?? DEFAULT_NOTIFY
  }

  setNotify(jobId: string, setting: NotifySetting): Promise<NotifySetting> {
    return this.change((state) => {
      state.notify[jobId] = setting
      return setting
    })
  }

  /** An answer to a finished run, from the phone (device) or the PC (null). */
  answer(
    runId: string,
    choice: RunAnswer['choice'],
    deviceId: string | null,
  ): Promise<RunAnswer> {
    return this.change((state) => {
      const answer = { choice, deviceId, at: Date.now() }
      state.answers[runId] = answer
      const ids = Object.keys(state.answers)
      for (const old of ids.slice(0, Math.max(0, ids.length - MAX_ANSWERS))) {
        delete state.answers[old]
      }
      return answer
    })
  }

  /** Every task with its newest run, as the phone's list and the PC's page show them. */
  async inbox(
    jobs: ScheduledJobRow[],
    runs: ScheduledJobRunRow[],
  ): Promise<InboxTask[]> {
    const state = await this.read()
    return jobs.map((job) => {
      const notify = state.notify[job.id] ?? DEFAULT_NOTIFY
      const run = runs
        .filter((r) => r.jobId === job.id)
        .sort((a, b) => b.startedAt - a.startedAt)[0]
      let lastRun: InboxRun | null = null
      if (run) {
        const ready = run.status !== 'running'
        const answer = state.answers[run.id] ?? null
        const remind =
          ready && !answer && notify.enabled && notify.remindAfterMinutes > 0
        lastRun = {
          runId: run.id,
          status: run.status,
          startedAt: run.startedAt,
          completedAt: run.completedAt ?? null,
          ready,
          summary: summaryOf(run),
          answer,
          remindAt: remind
            ? (run.completedAt ?? run.startedAt) +
              notify.remindAfterMinutes * 60_000
            : null,
        }
      }
      return {
        id: job.id,
        name: job.name,
        query: job.query,
        scheduleType: job.scheduleType,
        scheduleTime: job.scheduleTime,
        scheduleInterval: job.scheduleInterval,
        enabled: job.enabled,
        notify,
        lastRun,
      }
    })
  }
}
