import { describe, expect, it } from 'bun:test'
import { syncLinkAgentTarget } from './link-agent-target'

const KEY = 'ab'.repeat(32)
const LAUNCH_KEY = 'cd'.repeat(32)

function deps(
  running: boolean,
  agentTarget: string | undefined,
  proven = false,
) {
  const calls: { path: string; init?: unknown }[] = []
  const keys: string[] = []
  return {
    calls,
    keys,
    deps: {
      running: async () => (running ? { port: 1, token: 't' } : null),
      serverUrl: async () => 'http://127.0.0.1:9100',
      launchKey: async () => LAUNCH_KEY,
      control: (async (path: string, init?: unknown) => {
        calls.push({ path, init })
        if (path === 'status') {
          return { agent_target: agentTarget, agent_proven: proven }
        }
        return { agent_target: 'http://127.0.0.1:9100', agent_key: KEY }
      }) as never,
      giveKey: async (url: string, key: string) => {
        keys.push(`${url} ${key}`)
      },
    },
  }
}

describe('syncLinkAgentTarget', () => {
  it('tells a running link where the agent server answers, and gives that server the key', async () => {
    const { calls, keys, deps: d } = deps(true, '')
    await syncLinkAgentTarget(d)
    expect(calls).toEqual([
      { path: 'status', init: undefined },
      {
        path: 'agent-target',
        // ...with the agent server's launch key.
        init: {
          method: 'POST',
          body: { url: 'http://127.0.0.1:9100', key: LAUNCH_KEY },
        },
      },
    ])
    expect(keys).toEqual([`http://127.0.0.1:9100 ${KEY}`])
  })

  it('sends nothing when the link knows it and the server proved itself', async () => {
    const { calls, keys, deps: d } = deps(true, 'http://127.0.0.1:9100', true)
    await syncLinkAgentTarget(d)
    expect(calls.map((c) => c.path)).toEqual(['status'])
    expect(keys).toEqual([])
  })

  it('gives the key again when the server could not prove itself (it restarted)', async () => {
    const { calls, keys, deps: d } = deps(true, 'http://127.0.0.1:9100', false)
    await syncLinkAgentTarget(d)
    expect(calls.map((c) => c.path)).toEqual(['status', 'agent-target'])
    expect(keys).toHaveLength(1)
  })

  it('sends nothing while the link is not running', async () => {
    const { calls, deps: d } = deps(false, '')
    await syncLinkAgentTarget(d)
    expect(calls).toEqual([])
  })
})
