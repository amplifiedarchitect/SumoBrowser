/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: scheduled tasks for a paired phone. A phone (SumoLink's
 * headers) may read the task list, propose a task, delete one and answer a
 * finished run; only the PC confirms or declines a proposal and sets
 * notifications.
 */

import { zValidator } from '@hono/zod-validator'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import {
  PhoneSchedules,
  type ScheduleType,
} from '../../lib/schedules/phone-schedules'
import {
  dbScheduledJobRunStore,
  type ScheduledJobRunStore,
} from '../../lib/schedules/run-store'
import {
  dbScheduledJobStore,
  type ScheduledJobStore,
} from '../../lib/schedules/schedule-store'
import {
  PHONE_CDP_HEADER,
  PHONE_DEVICE_HEADER,
  phoneDeviceId,
} from '../services/phone-link'
import type { Env } from '../types'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** The link sends every field as a string (phoneAgentBody); the PC sends numbers. */
const ProposalSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    query: z.string().trim().min(1).max(4000),
    scheduleType: z.enum(['daily', 'hourly', 'minutes']),
    scheduleTime: z.string().regex(TIME).nullish(),
    scheduleInterval: z.coerce.number().int().min(1).max(1440).nullish(),
    /** A change to this task (an edit from the phone), not a new task. */
    jobId: z.string().uuid().nullish(),
  })
  .refine((p) => p.scheduleType !== 'daily' || !!p.scheduleTime, {
    message: 'A daily task requires a time (HH:MM)',
  })
  .refine((p) => p.scheduleType === 'daily' || !!p.scheduleInterval, {
    message: 'Hourly and minute tasks require an interval',
  })

const AnswerSchema = z.object({ choice: z.enum(['approved', 'seen']) })
const DecideSchema = z.object({
  choice: z.enum(['confirm', 'decline']),
  jobId: z.string().max(200).optional(),
})
const NotifySchema = z.object({
  enabled: z.boolean(),
  channel: z.enum(['phone', 'desktop', 'both']),
  remindAfterMinutes: z.number().int().min(0).max(1440),
})

interface PhoneSchedulesDeps {
  schedules?: PhoneSchedules
  jobs?: ScheduledJobStore
  runs?: ScheduledJobRunStore
}

/** Who asks: a phone (its id, or '' when SumoLink named none) or the PC (null). */
function phoneOf(c: Context<Env>): string | null {
  if (c.req.header(PHONE_CDP_HEADER) === undefined) return null
  return phoneDeviceId(c.req.header(PHONE_DEVICE_HEADER)) ?? ''
}

export function createPhoneScheduleRoutes(deps: PhoneSchedulesDeps = {}) {
  const schedules = deps.schedules ?? new PhoneSchedules()
  const jobs = deps.jobs ?? dbScheduledJobStore
  const runs = deps.runs ?? dbScheduledJobRunStore

  const pcOnly = (c: Context<Env>) =>
    phoneOf(c) !== null
      ? c.json({ error: 'This action is only available on the PC' }, 403)
      : null

  return new Hono<Env>()
    .get('/inbox', async (c) => {
      const phone = phoneOf(c)
      if (phone === '')
        return c.json({ error: 'SumoLink did not identify the phone' }, 403)
      const tasks = await schedules.inbox(await jobs.list(), await runs.list())
      const proposals = (await schedules.proposals(phone ?? undefined)).slice(
        -50,
      )
      return c.json({ tasks, proposals })
    })
    .post('/proposals', zValidator('json', ProposalSchema), async (c) => {
      const phone = phoneOf(c)
      if (!phone) {
        // The PC makes a task in its own dialog; a proposal is a phone's.
        return c.json({ error: 'Only a paired phone can request a task' }, 403)
      }
      const { jobId, ...input } = c.req.valid('json')
      if (jobId && !(await jobs.get(jobId))) {
        return c.json({ error: 'That task is no longer on the PC' }, 404)
      }
      try {
        const proposal = await schedules.propose(phone, {
          ...input,
          scheduleType: input.scheduleType as ScheduleType,
          editsJobId: jobId ?? null,
        })
        return c.json({ proposal }, 201)
      } catch (error) {
        return c.json(
          { error: error instanceof Error ? error.message : String(error) },
          429,
        )
      }
    })
    .get('/proposals', async (c) => {
      const refused = pcOnly(c)
      if (refused) return refused
      const all = await schedules.proposals()
      return c.json({ proposals: all.filter((p) => p.status === 'waiting') })
    })
    .delete('/tasks/:jobId', async (c) => {
      if (phoneOf(c) === '') {
        return c.json({ error: 'SumoLink did not identify the phone' }, 403)
      }
      const jobId = c.req.param('jobId')
      const removed = await jobs.remove(jobId)
      await schedules.forget(jobId)
      if (!removed) {
        // `gone` tells the phone this 404 from an older PC's missing route.
        return c.json(
          { error: 'That task is no longer on the PC', gone: true },
          404,
        )
      }
      return c.json({ deleted: true })
    })
    .post(
      '/proposals/:id/decide',
      zValidator('json', DecideSchema),
      async (c) => {
        const refused = pcOnly(c)
        if (refused) return refused
        const { choice, jobId } = c.req.valid('json')
        const proposal = await schedules.decide(
          c.req.param('id'),
          choice,
          jobId,
        )
        if (!proposal) {
          return c.json(
            { error: 'No matching task is awaiting a response' },
            404,
          )
        }
        return c.json({ proposal })
      },
    )
    .get('/notify/:jobId', async (c) => {
      const refused = pcOnly(c)
      if (refused) return refused
      return c.json(await schedules.notifyOf(c.req.param('jobId')))
    })
    .put('/notify/:jobId', zValidator('json', NotifySchema), async (c) => {
      const refused = pcOnly(c)
      if (refused) return refused
      return c.json(
        await schedules.setNotify(c.req.param('jobId'), c.req.valid('json')),
      )
    })
    .post(
      '/runs/:runId/answer',
      zValidator('json', AnswerSchema),
      async (c) => {
        const phone = phoneOf(c)
        if (phone === '') {
          return c.json({ error: 'SumoLink did not identify the phone' }, 403)
        }
        const run = await runs.get(c.req.param('runId'))
        if (!run || run.status === 'running') {
          return c.json({ error: 'No completed run with that ID' }, 404)
        }
        const answer = await schedules.answer(
          run.id,
          c.req.valid('json').choice,
          phone,
        )
        return c.json({ answer })
      },
    )
}

export type PhoneScheduleRoutes = ReturnType<typeof createPhoneScheduleRoutes>
