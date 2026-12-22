/**
 * @license
 * Copyright 2025 BrowserOS
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  agentOrigin,
  isAllowedOrigin,
  resetAllowedOriginsForTesting,
} from '../../../src/api/utils/cors'

describe('isAllowedOrigin', () => {
  const previousEnv = process.env.SUMO_TRUSTED_ORIGINS

  beforeEach(() => {
    resetAllowedOriginsForTesting()
  })
  afterEach(() => {
    process.env.SUMO_TRUSTED_ORIGINS = previousEnv
    resetAllowedOriginsForTesting()
  })

  it("rejects upstream's extension origin: Sumo does not hold its key", () => {
    delete process.env.SUMO_TRUSTED_ORIGINS
    expect(
      isAllowedOrigin('chrome-extension://bflpfmnmnokmjhmgnolecpppdbdophmk'),
    ).toBe(false)
  })

  it('accepts the Sumo agent extension origin with no configuration', () => {
    delete process.env.SUMO_TRUSTED_ORIGINS
    expect(
      isAllowedOrigin('chrome-extension://ecofhaglfmcenbodjofeljcmbjidndea'),
    ).toBe(true)
  })

  it('rejects unknown origins when env is empty', () => {
    process.env.SUMO_TRUSTED_ORIGINS = ''
    expect(isAllowedOrigin('https://example.com')).toBe(false)
    expect(isAllowedOrigin('chrome-extension://someotherid')).toBe(false)
    expect(isAllowedOrigin('null')).toBe(false)
  })

  it('accepts a single origin from env', () => {
    process.env.SUMO_TRUSTED_ORIGINS = 'chrome-extension://abcdef'
    expect(isAllowedOrigin('chrome-extension://abcdef')).toBe(true)
    expect(isAllowedOrigin('chrome-extension://other')).toBe(false)
  })

  it('accepts multiple comma-separated origins and trims whitespace', () => {
    process.env.SUMO_TRUSTED_ORIGINS =
      ' chrome-extension://abc , http://localhost:5173 '
    expect(isAllowedOrigin('chrome-extension://abc')).toBe(true)
    expect(isAllowedOrigin('http://localhost:5173')).toBe(true)
    expect(isAllowedOrigin('http://localhost:5174')).toBe(false)
  })

  it('is case-sensitive on origin match', () => {
    process.env.SUMO_TRUSTED_ORIGINS = 'chrome-extension://abc'
    expect(isAllowedOrigin('CHROME-EXTENSION://abc')).toBe(false)
  })

  it('treats port as part of the origin', () => {
    process.env.SUMO_TRUSTED_ORIGINS = 'http://localhost:5173'
    expect(isAllowedOrigin('http://localhost:5173')).toBe(true)
    expect(isAllowedOrigin('http://localhost:5174')).toBe(false)
    expect(isAllowedOrigin('http://localhost')).toBe(false)
  })

  it('normalizes configured URLs to browser origin strings', () => {
    process.env.SUMO_TRUSTED_ORIGINS =
      'http://localhost:5173/app,chrome-extension://abcdef/options'
    expect(isAllowedOrigin('http://localhost:5173')).toBe(true)
    expect(isAllowedOrigin('http://localhost:5173/app')).toBe(false)
    expect(isAllowedOrigin('chrome-extension://abcdef')).toBe(true)
  })

  it('ignores malformed configured origins', () => {
    process.env.SUMO_TRUSTED_ORIGINS =
      'not a url,http://localhost :5173,chrome-extension://abc'
    expect(isAllowedOrigin('not a url')).toBe(false)
    expect(isAllowedOrigin('http://localhost :5173')).toBe(false)
    expect(isAllowedOrigin('chrome-extension://abc')).toBe(true)
  })

  it('rejects the literal string "null" unless explicitly allowlisted', () => {
    process.env.SUMO_TRUSTED_ORIGINS = 'chrome-extension://abc'
    expect(isAllowedOrigin('null')).toBe(false)
  })

  it('drops empty entries between commas', () => {
    process.env.SUMO_TRUSTED_ORIGINS = 'chrome-extension://abc,,, ,'
    expect(isAllowedOrigin('chrome-extension://abc')).toBe(true)
    expect(isAllowedOrigin('')).toBe(false)
  })
})

describe('agentOrigin', () => {
  it("is the ID the browser passes, else Sumo's", () => {
    expect(agentOrigin('abcdefghijklmnopabcdefghijklmnop')).toBe(
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
    )
    expect(agentOrigin(undefined)).toBe(
      'chrome-extension://ecofhaglfmcenbodjofeljcmbjidndea',
    )
    expect(agentOrigin('not-an-id')).toBe(
      'chrome-extension://ecofhaglfmcenbodjofeljcmbjidndea',
    )
  })
})
