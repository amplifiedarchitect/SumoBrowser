/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import { ChatRequestSchema } from '../../src/api/types'

describe('ChatRequestSchema agent targets', () => {
  it('normalizes a legacy Sumo request without a target', () => {
    const parsed = ChatRequestSchema.parse({
      conversationId: crypto.randomUUID(),
      message: 'hello',
      provider: 'openai',
      providerId: 'provider-1',
      model: 'gpt-5',
    })

    expect(parsed.target).toEqual({
      type: 'sumo',
      providerId: 'provider-1',
    })
  })

  for (const providerId of [undefined, '']) {
    it(`uses the provider type when a legacy provider ID is ${providerId === undefined ? 'missing' : 'empty'}`, () => {
      const parsed = ChatRequestSchema.parse({
        conversationId: crypto.randomUUID(),
        message: 'hello',
        provider: 'openai',
        providerId,
        model: 'gpt-5',
      })

      expect(parsed.target).toEqual({
        type: 'sumo',
        providerId: 'openai',
      })
    })
  }

  it('accepts a Sumo target with ordinary provider configuration', () => {
    const parsed = ChatRequestSchema.parse({
      target: { type: 'sumo', providerId: 'provider-1' },
      conversationId: crypto.randomUUID(),
      message: 'hello',
      provider: 'openai',
      providerId: 'provider-1',
      model: 'gpt-5',
    })

    expect(parsed.target).toEqual({
      type: 'sumo',
      providerId: 'provider-1',
    })
  })

  for (const type of ['claude', 'codex'] as const) {
    it(`accepts a ${type} target without LLM provider fields`, () => {
      const parsed = ChatRequestSchema.parse({
        target: { type, agentId: crypto.randomUUID() },
        conversationId: crypto.randomUUID(),
        message: 'hello',
      })

      expect(parsed.target.type).toBe(type)
      expect('provider' in parsed).toBe(false)
    })
  }

  // A sumo target no longer has to name a provider. The server holds the
  // list and which one is selected, so the id is resolved there; this used to
  // be rejected because the request had to carry the whole configuration.
  it('accepts a sumo target with no provider id', () => {
    const parsed = ChatRequestSchema.safeParse({
      target: { type: 'sumo' },
      conversationId: crypto.randomUUID(),
      message: 'hello',
      provider: 'openai',
      providerId: 'provider-1',
      model: 'gpt-5',
    })

    expect(parsed.success).toBe(true)
  })

  // The smallest body the endpoint accepts: what to say and which conversation
  // it belongs to. Everything about the provider is resolved server side.
  it('accepts a request carrying only a message and a conversation', () => {
    const parsed = ChatRequestSchema.safeParse({
      conversationId: crypto.randomUUID(),
      message: 'hello',
    })

    expect(parsed.success).toBe(true)
  })

  it('rejects an untargeted legacy ACP provider request', () => {
    const parsed = ChatRequestSchema.safeParse({
      conversationId: crypto.randomUUID(),
      message: 'hello',
      provider: 'claude-code',
      providerId: 'provider-1',
      model: 'opus',
      acpAgentId: 'claude',
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects ACP fields disguised as an LLM provider request', () => {
    const parsed = ChatRequestSchema.safeParse({
      target: { type: 'sumo', providerId: 'provider-1' },
      conversationId: crypto.randomUUID(),
      message: 'hello',
      provider: 'claude-code',
      providerId: 'provider-1',
      model: 'opus',
      acpAgentId: 'claude',
    })

    expect(parsed.success).toBe(false)
  })
})

describe('ChatRequestSchema Sumo Advanced Settings', () => {
  const base = {
    conversationId: crypto.randomUUID(),
    message: 'hello',
    provider: 'llama-cpp',
    model: 'qwen3.6-27b',
  }

  it('carries max steps and the llama keep-alive policy', () => {
    const parsed = ChatRequestSchema.parse({
      ...base,
      maxSteps: 25,
      llamaKeepAlive: 'session',
      llamaIdleMinutes: 30,
    })
    expect(parsed).toMatchObject({
      maxSteps: 25,
      llamaKeepAlive: 'session',
      llamaIdleMinutes: 30,
    })
  })

  it('takes Always keep loaded (forever)', () => {
    expect(
      ChatRequestSchema.safeParse({ ...base, llamaKeepAlive: 'forever' })
        .success,
    ).toBe(true)
  })

  it('rejects an unknown policy and an idle time under the floor', () => {
    expect(
      ChatRequestSchema.safeParse({ ...base, llamaKeepAlive: 'always' })
        .success,
    ).toBe(false)
    expect(
      ChatRequestSchema.safeParse({ ...base, llamaIdleMinutes: 5 }).success,
    ).toBe(false)
  })
})
