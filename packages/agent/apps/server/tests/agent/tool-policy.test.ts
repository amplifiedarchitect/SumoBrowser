/**
 * The one gate on every tool of a chat session (agent/tool-policy.ts): read
 * at each call, so a switch to Social media mode during a run holds.
 */
import { describe, expect, it } from 'bun:test'
import { type ToolSet, tool } from 'ai'
import { z } from 'zod'
import {
  gateTools,
  offeredTools,
  refusedResult,
  type ToolPolicy,
} from '../../src/agent/tool-policy'

function toolsFor(ran: string[]): ToolSet {
  const make = (name: string) =>
    tool({
      description: name,
      inputSchema: z.object({ kind: z.string().optional() }),
      execute: async () => {
        ran.push(name)
        return 'ok'
      },
    })
  return { screenshot: make('screenshot'), run: make('run') }
}

describe('tool policy gate', () => {
  it('refuses a call before it runs and lets the others through, reading the policy at each call', async () => {
    const ran: string[] = []
    let social = false
    const policy: ToolPolicy = {
      offered: (name) => !social || name === 'screenshot',
      refusal: (name) =>
        social && name !== 'screenshot' ? `${name} is off` : undefined,
    }
    const tools = gateTools(toolsFor(ran), policy)
    const call = (name: string) =>
      tools[name]?.execute?.({}, { toolCallId: 't', messages: [] })

    expect(await call('run')).toBe('ok')
    expect(offeredTools(tools, policy)).toBeUndefined()

    social = true
    expect(await call('run')).toEqual(refusedResult('run is off'))
    expect(await call('screenshot')).toBe('ok')
    expect(ran).toEqual(['run', 'screenshot'])
    expect(offeredTools(tools, policy)).toEqual(['screenshot'])
  })

  it('without a policy the tools are unchanged', () => {
    const tools = toolsFor([])
    expect(gateTools(tools, undefined)).toBe(tools)
    expect(offeredTools(tools, undefined)).toBeUndefined()
  })
})
