/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import { normalizeProviderBaseUrl } from '../../src/lib/url-normalize'

describe('normalizeProviderBaseUrl', () => {
  it('rewrites a localhost host to 127.0.0.1, keeping port and path', () => {
    expect(normalizeProviderBaseUrl('http://localhost:8080/v1')).toBe(
      'http://127.0.0.1:8080/v1',
    )
  })

  it('matches localhost case-insensitively and trims whitespace', () => {
    expect(normalizeProviderBaseUrl('  http://LocalHost:11434/v1 ')).toBe(
      'http://127.0.0.1:11434/v1',
    )
  })

  it('does not add a trailing slash to a bare origin', () => {
    expect(normalizeProviderBaseUrl('http://localhost:1234')).toBe(
      'http://127.0.0.1:1234',
    )
    expect(normalizeProviderBaseUrl('http://localhost:1234/')).toBe(
      'http://127.0.0.1:1234/',
    )
  })

  it('leaves IPv6 loopback, LAN hosts and remote URLs untouched', () => {
    expect(normalizeProviderBaseUrl('http://[::1]:8080/v1')).toBe(
      'http://[::1]:8080/v1',
    )
    expect(normalizeProviderBaseUrl('http://192.168.1.42:8080/v1')).toBe(
      'http://192.168.1.42:8080/v1',
    )
    expect(normalizeProviderBaseUrl('https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1',
    )
    expect(normalizeProviderBaseUrl('http://my-localhost.lan/v1')).toBe(
      'http://my-localhost.lan/v1',
    )
  })

  it('returns empty or unparseable input unchanged (trimmed)', () => {
    expect(normalizeProviderBaseUrl(undefined)).toBe('')
    expect(normalizeProviderBaseUrl('   ')).toBe('')
    expect(normalizeProviderBaseUrl(' not a url ')).toBe('not a url')
  })
})
