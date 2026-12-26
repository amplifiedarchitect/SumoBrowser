import { describe, expect, it, mock } from 'bun:test'

mock.module('@wxt-dev/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: async () => null,
      setValue: async () => {},
      watch: () => () => {},
    }),
  },
}))

const { joinApprovedSync } = await import('./link-sync')

const HOST = 'a'.repeat(64)
const OWN = 'b'.repeat(64)

async function run(over: {
  asked?: boolean
  running?: boolean
  state?: string
  mine?: string
}) {
  const joined: string[] = []
  let asked = over.asked ?? true
  await joinApprovedSync({
    running: async () => over.running ?? true,
    control: (async (path: string) =>
      path === 'linked'
        ? { linked: true, sync_state: over.state }
        : { chain_id: HOST, seed: 'the seed' }) as never,
    asked: async () => asked,
    setAsked: async (value: boolean) => {
      asked = value
    },
    profile: async () => ({ chainId: over.mine ?? '' }) as never,
    join: async (seed: string) => {
      joined.push(seed)
      return true
    },
  })
  return { joined, asked }
}

describe('joinApprovedSync', () => {
  it('joins the profile that asked, once approved', async () => {
    expect(await run({ state: 'on' })).toEqual({
      joined: ['the seed'],
      asked: false,
    })
  })

  it('waits for the approval, and joins nothing before', async () => {
    for (const state of ['asking', 'asked'])
      expect(await run({ state })).toEqual({ joined: [], asked: true })
    expect(await run({ running: false, state: 'on' })).toEqual({
      joined: [],
      asked: true,
    })
  })

  it('leaves alone a profile that did not ask, and forgets a refused ask', async () => {
    expect((await run({ asked: false, state: 'on' })).joined).toEqual([])
    expect(await run({ state: undefined })).toEqual({
      joined: [],
      asked: false,
    })
  })

  it('leaves a profile with its own sync to the browser, until it is there', async () => {
    expect(await run({ state: 'on', mine: OWN })).toEqual({
      joined: [],
      asked: true,
    })
    expect(await run({ state: 'on', mine: HOST })).toEqual({
      joined: [],
      asked: false,
    })
  })
})
