/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the PC's side of scheduled tasks with a paired phone:
 * tasks a phone proposed (confirmed here, in the usual dialog), each task's
 * notification settings, and each finished run's ready / answered state.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { resolveAgentServerUrl } from '@/modules/sumo/agent-server-url.helpers'

export interface PhoneProposal {
  id: string
  deviceId: string
  name: string
  query: string
  scheduleType: 'daily' | 'hourly' | 'minutes'
  scheduleTime: string | null
  scheduleInterval: number | null
  createdAt: number
  status: 'waiting' | 'confirmed' | 'declined'
  /** A change the phone asks for to this task; null = a new task. */
  editsJobId: string | null
}

export type NotifyChannel = 'phone' | 'desktop' | 'both'

export interface NotifySetting {
  enabled: boolean
  channel: NotifyChannel
  remindAfterMinutes: number
}

export interface RunAnswer {
  choice: 'approved' | 'seen'
  deviceId: string | null
  at: number
}

export interface InboxTask {
  id: string
  notify: NotifySetting
  lastRun: {
    runId: string
    status: 'running' | 'completed' | 'failed'
    ready: boolean
    answer: RunAnswer | null
  } | null
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export async function schedulesCall<T>(
  path: string,
  init?: RequestInit,
  fetchImpl: Fetch = fetch,
  baseUrl?: string,
): Promise<T> {
  const base = baseUrl ?? (await resolveAgentServerUrl())
  const res = await fetchImpl(`${base}/schedules${path}`, init)
  const body = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok)
    throw new Error(body.error || `Sumo returned error ${res.status}`)
  return body as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const PROPOSALS_KEY = ['sumo-phone-proposals'] as const
const INBOX_KEY = ['sumo-schedule-inbox'] as const

/** Tasks a phone proposed, waiting for the PC; asked again every 30 s. */
export function usePhoneProposals() {
  return useQuery({
    queryKey: PROPOSALS_KEY,
    queryFn: async () =>
      (await schedulesCall<{ proposals: PhoneProposal[] }>('/proposals'))
        .proposals,
    refetchInterval: 30_000,
  })
}

export function useDecideProposal() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      id: string
      choice: 'confirm' | 'decline'
      jobId?: string
    }) =>
      schedulesCall(
        `/proposals/${encodeURIComponent(input.id)}/decide`,
        json('POST', { choice: input.choice, jobId: input.jobId }),
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: PROPOSALS_KEY }),
  })
}

/** Every task's notifications and newest run, as the phone sees them too. */
export function useScheduleInbox() {
  return useQuery({
    queryKey: INBOX_KEY,
    queryFn: async () =>
      (await schedulesCall<{ tasks: InboxTask[] }>('/inbox')).tasks,
    refetchInterval: 30_000,
  })
}

export function useSetNotify() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { jobId: string; setting: NotifySetting }) =>
      schedulesCall<NotifySetting>(
        `/notify/${encodeURIComponent(input.jobId)}`,
        json('PUT', input.setting),
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: INBOX_KEY }),
  })
}

export function useAnswerRun() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { runId: string; choice: RunAnswer['choice'] }) =>
      schedulesCall(
        `/runs/${encodeURIComponent(input.runId)}/answer`,
        json('POST', { choice: input.choice }),
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: INBOX_KEY }),
  })
}

/** What a task's newest run says on both screens: ready, and who answered. */
export function describeRun(run: InboxTask['lastRun']): string | null {
  if (!run) return null
  if (!run.ready) return 'Running'
  const head = run.status === 'failed' ? 'Failed' : 'Ready'
  if (!run.answer) return `${head}, not answered yet`
  const where = run.answer.deviceId ? 'on your phone' : 'here'
  const what = run.answer.choice === 'approved' ? 'Approved' : 'Seen'
  return `${head}. ${what} ${where}`
}
