import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { resolve } from 'node:path'

import { loadBuildConfig } from '@sumo/build-server-tools'

import { sumoServerBuildProduct } from './descriptor'

const agentRoot = resolve(import.meta.dir, '../../..')
const KEYS = ['SENTRY_DSN', 'NODE_ENV'] as const
let saved: Partial<Record<(typeof KEYS)[number], string>> = {}

beforeEach(() => {
  saved = {}
  for (const key of KEYS) {
    saved[key] = process.env[key]
    delete process.env[key]
  }
})

afterEach(() => {
  for (const key of KEYS) {
    const value = saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('Sumo server build descriptor', () => {
  it('requires no telemetry key and bakes telemetry off', () => {
    expect(sumoServerBuildProduct.env.requiredInlineEnvKeys).toEqual([])
    for (const ci of [true, false]) {
      const { envVars } = loadBuildConfig(agentRoot, sumoServerBuildProduct, {
        ci,
      })
      expect(envVars.SENTRY_DSN).toBe('')
    }
  })

  it('always compiles a production binary', () => {
    process.env.NODE_ENV = 'development'
    const { envVars } = loadBuildConfig(agentRoot, sumoServerBuildProduct)
    expect(envVars.NODE_ENV).toBe('production')
  })

  it('still lets a build opt in to a telemetry key explicitly', () => {
    process.env.SENTRY_DSN = 'https://key@sentry.example/1'
    const { envVars } = loadBuildConfig(agentRoot, sumoServerBuildProduct)
    expect(envVars.SENTRY_DSN).toBe('https://key@sentry.example/1')
  })
})
