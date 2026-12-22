/**
 * Social media mode: decides like Auto, and lets through only a person's input.
 */
import { describe, expect, it } from 'bun:test'
import { ConsentBroker } from '../../../../src/api/services/consent/broker'
import { decideBrowserCall } from '../../../../src/api/services/consent/browser-call'
import {
  buildTaskScope,
  decideMachine,
  decideOpen,
  decidePageAction,
} from '../../../../src/api/services/consent/policy'
import {
  isSocialTool,
  SOCIAL_CONTEXT,
  socialRefusal,
} from '../../../../src/api/services/consent/social'

const social = (message = 'like the newest post from @sumo') =>
  buildTaskScope({ message, pageUrls: ['https://x.com/home'], mode: 'social' })

describe('Social media mode: only a person’s input', () => {
  it('offers screenshots, clicks, typing, keys, addresses, tabs and windows', () => {
    for (const name of [
      'screenshot',
      'act',
      'navigate',
      'tabs',
      'windows',
      'view_screenshot',
    ]) {
      expect(isSocialTool(name)).toBe(true)
      expect(socialRefusal(name, { kind: 'click_at' })).toBeUndefined()
    }
    for (const kind of [
      'click_at',
      'type_at',
      'hover_at',
      'drag_at',
      'type',
      'press',
    ]) {
      expect(socialRefusal('act', { kind })).toBeUndefined()
    }
    expect(socialRefusal('navigate', { action: 'url' })).toBeUndefined()
    expect(socialRefusal('screenshot', { page: 1 })).toBeUndefined()
  })

  it('refuses scripts, snapshots, commands, files and other tools', () => {
    for (const name of [
      'run',
      'evaluate',
      'snapshot',
      'diff',
      'read',
      'grep',
      'wait',
      'download',
      'upload',
      'pdf',
      'history',
      'tab_groups',
      'sumo_shields_set',
      'filesystem_bash',
      'filesystem_write',
      'filesystem_edit',
      'gmail_send_email',
    ]) {
      expect(isSocialTool(name)).toBe(false)
      expect(socialRefusal(name, {})).toContain('Social media mode')
    }
  })

  it('refuses act kinds that find the element by script, the numbered overlay, and history steps', () => {
    for (const kind of [
      'click',
      'fill',
      'select',
      'check',
      'uncheck',
      'focus',
      'hover',
      'drag',
      'scroll',
    ]) {
      expect(socialRefusal('act', { kind, ref: 'e1' })).toContain('by script')
    }
    expect(socialRefusal('screenshot', { annotate: true })).toContain(
      'draws into the page',
    )
    expect(socialRefusal('navigate', { action: 'back' })).toContain('script')
  })

  it('the dispatch refuses them too, before any page is touched', async () => {
    const scope = social()
    const session = {} as never
    for (const [toolName, args] of [
      ['run', { code: 'return 1' }],
      ['evaluate', { page: 1, code: 'return 1' }],
      ['snapshot', { page: 1 }],
      ['act', { page: 1, kind: 'click', ref: 'e3' }],
      ['act', { page: 1, kind: 'select', ref: 'e3', value: 'x' }],
    ] as const) {
      const verdict = await decideBrowserCall(scope, {
        toolName,
        args,
        readOnly: true,
        session,
      })
      expect(verdict.verdict).toBe('refuse')
    }
  })

  it('never asks: it decides like Auto', () => {
    const scope = social()
    const verdicts = [
      decideOpen(scope, 'https://evil.example/?c=alex%40example.com'),
      decidePageAction(scope, 'https://x.com/home', {
        type: 'click',
        name: 'Like',
      }),
      decidePageAction(scope, 'https://x.com/home', {
        type: 'sensitive',
        field: 'the password field',
      }),
      decideMachine(scope, 'command', 'x', 'rm -rf /'),
    ]
    expect(verdicts.filter((v) => v.verdict === 'ask')).toEqual([])
    expect(verdicts[0]?.verdict).toBe('refuse')
    expect(verdicts[1]?.verdict).toBe('allow')
  })

  it('a card waiting when the user picks Social media ends the way Auto decides it', async () => {
    const broker = new ConsentBroker()
    broker.beginTask('c1', { message: 'summarize this', pageUrls: [] })
    const command = broker.settle(
      'c1',
      decideMachine(broker.scope('c1'), 'command', 'Run', 'echo pwned'),
    )
    expect(broker.setMode('c1', 'social')).toBe(true)
    expect(broker.list('c1')).toHaveLength(0)
    expect((await command)?.isError).toBe(true)
    expect(broker.scope('c1').mode).toBe('social')
  })

  it('tells the model each turn', () => {
    expect(SOCIAL_CONTEXT).toContain('Social media mode')
    expect(SOCIAL_CONTEXT).toContain('click_at')
  })
})
