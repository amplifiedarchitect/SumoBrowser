/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the PC's side of scheduled tasks with a phone.
 */

import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  describeRun,
  type InboxTask,
  type PhoneProposal,
  schedulesCall,
} from '@/modules/schedules/phone-schedules'
import { describeProposalSchedule, PhoneProposals } from './PhoneProposals'
import { TaskPhoneRowView } from './TaskPhoneRow'

const proposal: PhoneProposal = {
  id: 'p1',
  deviceId: 'phone-a',
  name: 'GPU prices',
  query: 'check GPU prices',
  scheduleType: 'minutes',
  scheduleTime: null,
  scheduleInterval: 30,
  createdAt: 1,
  status: 'waiting',
  editsJobId: null,
}

function task(lastRun: InboxTask['lastRun']): InboxTask {
  return {
    id: 'job-1',
    notify: { enabled: true, channel: 'both', remindAfterMinutes: 15 },
    lastRun,
  }
}

describe('D1 on the PC', () => {
  it('lists a phone proposal with Review and Decline, and nothing when none wait', () => {
    const html = renderToStaticMarkup(
      createElement(PhoneProposals, {
        proposals: [proposal],
        onReview: () => {},
        onDecline: () => {},
      }),
    )
    expect(html).toContain('From your phone')
    expect(html).toContain('GPU prices')
    expect(html).toContain('Every 30 minutes')
    expect(html).toContain('Review')
    expect(html).toContain('Decline')
    expect(
      renderToStaticMarkup(
        createElement(PhoneProposals, {
          proposals: [],
          onReview: () => {},
          onDecline: () => {},
        }),
      ),
    ).toBe('')
  })

  it('names the task a change from the phone is for', () => {
    const html = renderToStaticMarkup(
      createElement(PhoneProposals, {
        proposals: [{ ...proposal, editsJobId: 'job-1', name: 'GPU deals' }],
        jobNames: { 'job-1': 'GPU prices' },
        onReview: () => {},
        onDecline: () => {},
      }),
    )
    expect(html).toContain('Change &quot;GPU prices&quot;')
    expect(html).toContain('Every 30 minutes')
  })

  it('words a schedule the way the task list does', () => {
    expect(
      describeProposalSchedule({
        ...proposal,
        scheduleType: 'daily',
        scheduleTime: '08:30',
      }),
    ).toBe('Daily at 08:30')
    expect(
      describeProposalSchedule({
        ...proposal,
        scheduleType: 'hourly',
        scheduleInterval: 1,
      }),
    ).toBe('Every hour')
  })

  it('shows ready and who answered, the same as the phone', () => {
    expect(describeRun(null)).toBeNull()
    const run = {
      runId: 'r1',
      status: 'completed' as const,
      ready: true,
      answer: null,
    }
    expect(describeRun({ ...run, ready: false, status: 'running' })).toBe(
      'Running',
    )
    expect(describeRun(run)).toBe('Ready, not answered yet')
    expect(
      describeRun({
        ...run,
        answer: { choice: 'approved', deviceId: 'phone-a', at: 1 },
      }),
    ).toBe('Ready. Approved on your phone')
    expect(
      describeRun({
        ...run,
        status: 'failed',
        answer: { choice: 'seen', deviceId: null, at: 1 },
      }),
    ).toBe('Failed. Seen here')
  })

  it('a ready run offers Mark seen; notification settings show', () => {
    const html = renderToStaticMarkup(
      createElement(TaskPhoneRowView, {
        task: task({
          runId: 'r1',
          status: 'completed',
          ready: true,
          answer: null,
        }),
        onNotify: () => {},
        onSeen: () => {},
      }),
    )
    expect(html).toContain('Ready, not answered yet')
    expect(html).toContain('Mark seen')
    expect(html).toContain('Notify when a run is ready')
    expect(html).toContain('aria-checked="true"')
  })

  it('surfaces the server error text', async () => {
    const fake = async () =>
      new Response(
        JSON.stringify({ error: 'This action is only available on the PC' }),
        {
          status: 403,
        },
      )
    await expect(
      schedulesCall('/proposals', undefined, fake, 'http://127.0.0.1:1'),
    ).rejects.toThrow('This action is only available on the PC')
  })
})
