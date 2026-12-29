import { describe, expect, it } from 'bun:test'
import type { LinkStatus } from '@/lib/sumo/link'
import {
  describeLinkDevice,
  describeLinked,
  describeLinkProvider,
  describeLinkStatus,
  isLinkHighlight,
  isLinkProvider,
  linkSettingsPath,
  sameTarget,
  timeLeft,
} from './sumo-link.helpers'

const base: LinkStatus = {
  running: true,
  version: '0.1.0',
  bootstrap: 100,
  onion: 'abc.onion',
  reachable: true,
  devices: 1,
  ai_target: '',
  sync: 'no-chain',
}

describe('SumoLink helpers', () => {
  it('offers the link only for local model servers', () => {
    for (const t of ['llama-cpp', 'strata', 'sumo-run', 'ollama', 'lmstudio'])
      expect(isLinkProvider(t)).toBe(true)
    for (const t of ['openai', 'anthropic', 'openrouter', 'openai-compatible'])
      expect(isLinkProvider(t)).toBe(false)
  })

  it('opens the Advanced tab with the card highlighted', () => {
    expect(linkSettingsPath()).toBe(
      'app.html#/settings/advanced?highlight=sumo-link',
    )
  })

  it('rings the card for the card and for the tray switch, nothing else', () => {
    // The browser's tray notice links to ?highlight=sumo-link-tray.
    expect(isLinkHighlight('sumo-link')).toBe(true)
    expect(isLinkHighlight('sumo-link-tray')).toBe(true)
    expect(isLinkHighlight('shields')).toBe(false)
    expect(isLinkHighlight(null)).toBe(false)
  })

  it('describes each state', () => {
    expect(describeLinkStatus(undefined, false).text).toBe('Starting…')
    expect(describeLinkStatus({ ...base, bootstrap: 45 }, true).text).toBe(
      'Connecting to Tor… 45%',
    )
    expect(describeLinkStatus({ ...base, onion: '' }, true).tone).toBe('ok')
    expect(describeLinkStatus(base, true).text).toBe('Reachable')
    expect(describeLinkStatus({ ...base, reachable: false }, true).tone).toBe(
      'wait',
    )
    expect(
      describeLinkStatus({ ...base, tor_error: 'tor exited' }, true),
    ).toEqual({ text: 'tor exited', tone: 'error' })
  })

  it('matches the helper’s spelling of a target', () => {
    expect(
      sameTarget('http://localhost:8080/v1/', 'http://127.0.0.1:8080/v1'),
    ).toBe(true)
    expect(
      sameTarget('http://127.0.0.1:8080/v1', 'http://127.0.0.1:11434/v1'),
    ).toBe(false)
    expect(sameTarget('', 'http://127.0.0.1:8080/v1')).toBe(false)
  })

  it('says connected while linked and reachable, and what is missing', () => {
    const up = { enabled: true, computer: { state: 'connected' as const } }
    expect(
      describeLinkProvider(
        { ...up, assistant: { state: 'ready', model: 'gpt-5' } },
        'old',
      ),
    ).toBe('Connected · gpt-5')
    expect(describeLinkProvider({ ...up, assistant: undefined }, 'big')).toBe(
      'Connected · big',
    )
    expect(
      describeLinkProvider({ ...up, assistant: { state: 'none' } }, 'm'),
    ).toContain('no assistant set up')
    expect(
      describeLinkProvider(
        { ...up, computer: { state: 'connecting' }, assistant: undefined },
        'm',
      ),
    ).toBe('Connecting to the other computer…')
    expect(
      describeLinkProvider({ ...up, enabled: false, assistant: null }, 'm'),
    ).toContain('SumoLink is off')
    expect(describeLinked({ state: 'connected' }, null).tone).toBe('ok')
    expect(describeLinked({ state: 'connecting' }, null).tone).toBe('wait')
    expect(
      describeLinked({ state: 'connected' }, { state: 'closed' }).text,
    ).toBe('Linked, but Sumo is closed on the other computer. Open it there.')
    // No answer from the assistant yet is no reason to call the computer unreachable.
    expect(
      describeLinked({ state: 'connected' }, { state: 'unreachable' }).tone,
    ).toBe('wait')
    for (const text of [
      describeLinked({ state: 'unreachable' }, { state: 'ready' }).text,
      describeLinkProvider(
        { ...up, computer: { state: 'unreachable' }, assistant: undefined },
        'm',
      ),
    ])
      expect(text).toStartWith('Unreachable. Check that')
  })

  it('names a device’s kind and its sync', () => {
    const d = { id: '1', name: 'B', created: '', last_seen: '0001-01-01' }
    expect(describeLinkDevice({ ...d, kind: 'computer', sync: 'asked' })).toBe(
      'Computer · asks to sync · Not seen yet',
    )
    expect(describeLinkDevice(d)).toBe('Not seen yet')
  })

  it('counts the QR down', () => {
    const now = Date.parse('2026-12-13T12:00:00Z')
    expect(timeLeft('2026-12-13T12:09:30Z', now)).toBe('9:30')
    expect(timeLeft('2026-12-13T11:59:00Z', now)).toBe('expired')
  })
})
