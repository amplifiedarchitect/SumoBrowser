/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: a phone proposes a task and the PC confirms it; a task
 * the PC made shows on the phone with a checkbox per finished run; ready and
 * answered show on both.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPhoneScheduleRoutes } from '../../../src/api/routes/phone-schedules'
import {
  PHONE_CDP_HEADER,
  PHONE_DEVICE_HEADER,
} from '../../../src/api/services/phone-link'
import type { ScheduledJobRunRow } from '../../../src/lib/db/schema/scheduled-job-runs'
import type { ScheduledJobRow } from '../../../src/lib/db/schema/scheduled-jobs'
import { PhoneSchedules } from '../../../src/lib/schedules/phone-schedules'

const PHONE = { [PHONE_CDP_HEADER]: '41234', [PHONE_DEVICE_HEADER]: 'phone-a' }

let dir: string
let jobs: ScheduledJobRow[]
let runs: ScheduledJobRunRow[]

function app() {
  const file = join(dir, 'phone-schedules.json')
  return createPhoneScheduleRoutes({
    schedules: new PhoneSchedules(() => file),
    jobs: {
      list: async () => jobs,
      get: async (id) => jobs.find((j) => j.id === id) ?? null,
      upsert: async () => {
        throw new Error('unused')
      },
      remove: async (id) => {
        const before = jobs.length
        jobs = jobs.filter((j) => j.id !== id)
        return jobs.length < before
      },
    },
    runs: {
      list: async () => runs,
      get: async (id) => runs.find((r) => r.id === id) ?? null,
      upsert: async () => {
        throw new Error('unused')
      },
      remove: async () => false,
      prune: async () => 0,
    },
  })
}

function send(
  a: ReturnType<typeof app>,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return a.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sumo-d1-'))
  jobs = []
  runs = []
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('D1: scheduled tasks with a phone', () => {
  it('a phone proposes (fields as strings, as the link sends them) and the PC confirms', async () => {
    const a = app()
    const made = await send(
      a,
      'POST',
      '/proposals',
      {
        name: 'Prices',
        query: 'check GPU prices',
        scheduleType: 'minutes',
        scheduleInterval: '30',
      },
      PHONE,
    )
    expect(made.status).toBe(201)
    const { proposal } = (await made.json()) as { proposal: { id: string } }

    // The PC sees it waiting; the phone cannot list or decide others'.
    const waiting = (await (await send(a, 'GET', '/proposals')).json()) as {
      proposals: Array<{ id: string; scheduleInterval: number }>
    }
    expect(waiting.proposals.map((p) => p.id)).toEqual([proposal.id])
    expect(waiting.proposals[0].scheduleInterval).toBe(30)
    expect((await send(a, 'GET', '/proposals', undefined, PHONE)).status).toBe(
      403,
    )
    expect(
      (
        await send(
          a,
          'POST',
          `/proposals/${proposal.id}/decide`,
          { choice: 'confirm' },
          PHONE,
        )
      ).status,
    ).toBe(403)

    const decided = await send(a, 'POST', `/proposals/${proposal.id}/decide`, {
      choice: 'confirm',
      jobId: 'job-1',
    })
    expect(decided.status).toBe(200)

    // The phone's list shows its proposal confirmed, with the task it became.
    const inbox = (await (
      await send(a, 'GET', '/inbox', undefined, PHONE)
    ).json()) as {
      proposals: Array<{ status: string; jobId: string }>
    }
    expect(inbox.proposals[0]).toMatchObject({
      status: 'confirmed',
      jobId: 'job-1',
    })
  })

  it('a phone proposes a change to a task; confirming names that task', async () => {
    const now = Date.now()
    const id = '5b2c8f9e-1d3a-4c6b-9e7f-0a1b2c3d4e5f'
    jobs = [
      {
        id,
        name: 'News',
        query: 'news',
        scheduleType: 'daily',
        scheduleTime: '08:00',
        scheduleInterval: null,
        enabled: true,
        providerId: null,
        lastRunAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ]
    const a = app()
    // The phone reads the prompt so it can open the task to change it.
    const inbox = (await (
      await send(a, 'GET', '/inbox', undefined, PHONE)
    ).json()) as { tasks: Array<{ id: string; query: string }> }
    expect(inbox.tasks[0]).toMatchObject({ id, query: 'news' })

    const change = {
      name: 'News',
      query: 'world news',
      scheduleType: 'daily',
      scheduleTime: '07:30',
      jobId: id,
    }
    const made = await send(a, 'POST', '/proposals', change, PHONE)
    expect(made.status).toBe(201)
    const { proposal } = (await made.json()) as {
      proposal: { id: string; editsJobId: string }
    }
    expect(proposal.editsJobId).toBe(id)

    // Nothing changes until the PC confirms; then the proposal names the task.
    const decided = (await (
      await send(a, 'POST', `/proposals/${proposal.id}/decide`, {
        choice: 'confirm',
      })
    ).json()) as { proposal: { status: string; jobId: string } }
    expect(decided.proposal).toMatchObject({ status: 'confirmed', jobId: id })

    // A change to a task the PC no longer has, or a malformed id, is refused.
    const gone = { ...change, jobId: '00000000-0000-4000-8000-000000000000' }
    expect((await send(a, 'POST', '/proposals', gone, PHONE)).status).toBe(404)
    const bad = { ...change, jobId: 'job-1' }
    expect((await send(a, 'POST', '/proposals', bad, PHONE)).status).toBe(400)
  })

  it('the PC cannot propose, and a bad schedule is refused', async () => {
    const a = app()
    const body = {
      name: 'x',
      query: 'y',
      scheduleType: 'daily',
      scheduleTime: '09:00',
    }
    expect((await send(a, 'POST', '/proposals', body)).status).toBe(403)
    expect(
      (
        await send(
          a,
          'POST',
          '/proposals',
          { ...body, scheduleTime: undefined },
          PHONE,
        )
      ).status,
    ).toBe(400)
    expect(
      (
        await send(
          a,
          'POST',
          '/proposals',
          { ...body, scheduleTime: '25:00' },
          PHONE,
        )
      ).status,
    ).toBe(400)
  })

  it('a finished run is ready on both, the phone ticks it, both see the answer', async () => {
    const now = Date.now()
    jobs = [
      {
        id: 'job-1',
        name: 'News',
        query: 'news',
        scheduleType: 'daily',
        scheduleTime: '08:00',
        scheduleInterval: null,
        enabled: true,
        providerId: null,
        lastRunAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ]
    runs = [
      {
        id: 'run-1',
        jobId: 'job-1',
        status: 'completed',
        startedAt: now - 1000,
        completedAt: now,
        result: null,
        finalResult: 'Three stories today.',
        executionLog: null,
        toolCalls: null,
        error: null,
        createdAt: now,
        updatedAt: now,
      },
    ]
    const a = app()
    await send(a, 'PUT', '/notify/job-1', {
      enabled: true,
      channel: 'phone',
      remindAfterMinutes: 15,
    })
    type Inbox = {
      tasks: Array<{
        notify: { channel: string }
        lastRun: {
          ready: boolean
          summary: string
          answer: unknown
          remindAt: number | null
        }
      }>
    }
    const before = (await (
      await send(a, 'GET', '/inbox', undefined, PHONE)
    ).json()) as Inbox
    expect(before.tasks[0].lastRun).toMatchObject({
      ready: true,
      summary: 'Three stories today.',
      answer: null,
      remindAt: now + 15 * 60_000,
    })
    expect(before.tasks[0].notify.channel).toBe('phone')

    expect(
      (
        await send(
          a,
          'POST',
          '/runs/run-1/answer',
          { choice: 'approved' },
          PHONE,
        )
      ).status,
    ).toBe(200)
    const after = (await (await send(a, 'GET', '/inbox')).json()) as Inbox
    expect(after.tasks[0].lastRun.answer).toMatchObject({
      choice: 'approved',
      deviceId: 'phone-a',
    })
    expect(after.tasks[0].lastRun.remindAt).toBeNull()
  })

  it('a phone deletes a task of the PC, with the change to it that waited', async () => {
    const now = Date.now()
    const id = '5b2c8f9e-1d3a-4c6b-9e7f-0a1b2c3d4e5f'
    const other = '6c3d9a0f-2e4b-4d7c-8f80-1b2c3d4e5f60'
    const job = (jobId: string, name: string): ScheduledJobRow => ({
      id: jobId,
      name,
      query: 'news',
      scheduleType: 'daily',
      scheduleTime: '08:00',
      scheduleInterval: null,
      enabled: true,
      providerId: null,
      lastRunAt: null,
      createdAt: now,
      updatedAt: now,
    })
    jobs = [job(id, 'News'), job(other, 'Prices')]
    const a = app()
    const change = {
      name: 'News',
      query: 'world news',
      scheduleType: 'daily',
      scheduleTime: '07:30',
      jobId: id,
    }
    await send(a, 'POST', '/proposals', change, PHONE)
    await send(a, 'POST', '/proposals', { ...change, jobId: other }, PHONE)

    // A phone SumoLink did not name deletes nothing.
    const unnamed = { [PHONE_CDP_HEADER]: '41234' }
    expect(
      (await send(a, 'DELETE', `/tasks/${id}`, undefined, unnamed)).status,
    ).toBe(403)
    expect(jobs).toHaveLength(2)

    expect(
      (await send(a, 'DELETE', `/tasks/${id}`, undefined, PHONE)).status,
    ).toBe(200)
    const inbox = (await (
      await send(a, 'GET', '/inbox', undefined, PHONE)
    ).json()) as {
      tasks: Array<{ id: string }>
      proposals: Array<{ editsJobId: string }>
    }
    expect(inbox.tasks.map((t) => t.id)).toEqual([other])
    expect(inbox.proposals.map((p) => p.editsJobId)).toEqual([other])

    // Again: it says the task is gone, which an older PC's 404 does not.
    const again = await send(a, 'DELETE', `/tasks/${id}`, undefined, PHONE)
    expect(again.status).toBe(404)
    expect(await again.json()).toMatchObject({ gone: true })
  })

  it('a phone cannot change notifications, and a running run is not ready', async () => {
    const now = Date.now()
    runs = [
      {
        id: 'run-2',
        jobId: 'job-1',
        status: 'running',
        startedAt: now,
        completedAt: null,
        result: null,
        finalResult: null,
        executionLog: null,
        toolCalls: null,
        error: null,
        createdAt: now,
        updatedAt: now,
      },
    ]
    const a = app()
    expect(
      (
        await send(
          a,
          'PUT',
          '/notify/job-1',
          { enabled: false, channel: 'phone', remindAfterMinutes: 0 },
          PHONE,
        )
      ).status,
    ).toBe(403)
    expect(
      (await send(a, 'POST', '/runs/run-2/answer', { choice: 'seen' }, PHONE))
        .status,
    ).toBe(404)
  })
})
