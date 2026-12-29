import { describe, expect, it, mock } from 'bun:test'
import type { LlmProviderConfig } from '@/lib/llm-providers/types'
import type { LinkedComputer, LinkLinked } from '@/lib/sumo/link'
import type { LinkAssistant } from './link-provider'

mock.module('@wxt-dev/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: async () => null,
      setValue: async () => {},
      watch: () => () => {},
    }),
  },
}))

const {
  isLinkModelUrl,
  LINK_PROVIDER_ID,
  readLinkAssistant,
  syncLinkProvider,
} = await import('./link-provider')

const AI = `http://127.0.0.1:41234/link/${'ab'.repeat(32)}/ai/v1`
const provider = (over: Partial<LlmProviderConfig>): LlmProviderConfig => ({
  id: 'p1',
  type: 'openai',
  name: 'Mine',
  modelId: 'gpt',
  supportsImages: true,
  contextWindow: 1000,
  temperature: 0.2,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})
const earlier = provider({
  id: 'old',
  type: 'openai-compatible',
  name: 'Linked computer',
  baseUrl: AI,
})

/** One computer: its link, its provider list and what the other one answers. */
function computer(start: {
  rows?: LlmProviderConfig[]
  selected?: string | null
  answer?: LinkAssistant
  link?: Partial<LinkLinked> | null
}) {
  const pc = {
    rows: start.rows ?? [],
    selected: start.selected ?? null,
    answer: start.answer ?? { state: 'ready', model: 'big', contextWindow: 9 },
    link: (start.link === null
      ? null
      : {
          linked: true,
          reachable: true,
          ai_url: AI,
          ...start.link,
        }) as LinkLinked | null,
    asked: 0,
    urls: [] as string[],
    writes: 0,
    sync: (ask?: number) =>
      syncLinkProvider(
        { ask },
        {
          linked: async () => pc.link,
          read: async (url) => {
            pc.asked++
            pc.urls.push(url)
            return pc.answer
          },
          list: async () => pc.rows,
          put: async (row) => {
            pc.writes++
            pc.rows = [...pc.rows.filter((p) => p.id !== row.id), row]
          },
          remove: async (id) => {
            pc.rows = pc.rows.filter((p) => p.id !== id)
            if (pc.selected === id) pc.selected = null
          },
          getDefault: async () => pc.selected,
          setDefault: async (id) => {
            pc.selected = id
          },
        },
      ),
    row: () => pc.rows.find((p) => p.id === LINK_PROVIDER_ID),
  }
  return pc as Omit<typeof pc, 'answer'> & { answer: LinkAssistant }
}

describe('SumoLink as a provider', () => {
  it('appears by itself after linking, as the default', async () => {
    const pc = computer({ rows: [provider({})], selected: 'p1' })
    await pc.sync()
    expect(pc.row()).toMatchObject({
      type: 'sumo-link',
      name: 'SumoLink',
      baseUrl: AI,
      modelId: 'big',
      contextWindow: 9,
    })
    expect(pc.selected).toBe(LINK_PROVIDER_ID)
  })

  it('appears with no assistant over there too, and follows when there is one', async () => {
    const pc = computer({ answer: { state: 'none' } })
    expect((await pc.sync(0))?.state).toBe('none')
    expect(pc.row()?.type).toBe('sumo-link')
    pc.answer = { state: 'ready', model: 'new' }
    await pc.sync()
    expect(pc.row()?.modelId).toBe('new')
  })

  it('keeps another choice made later, and asks and writes nothing then', async () => {
    const pc = computer({ rows: [provider({})] })
    await pc.sync()
    pc.selected = 'p1'
    const { asked, writes } = pc
    await pc.sync()
    await pc.sync(0)
    expect(pc.selected).toBe('p1')
    expect(pc.asked).toBe(asked + 1)
    expect(pc.writes).toBe(writes)
  })

  it('follows a new address and a new model', async () => {
    const pc = computer({})
    await pc.sync()
    const moved = AI.replace('41234', '41999')
    pc.link = { ...pc.link, ai_url: moved } as LinkLinked
    await pc.sync()
    expect(pc.row()).toMatchObject({ baseUrl: moved, modelId: 'big' })
    pc.answer = { state: 'ready', model: 'other' }
    await pc.sync(0)
    expect(pc.row()?.modelId).toBe('other')
    // No answer changes nothing.
    pc.answer = { state: 'unreachable' }
    await pc.sync(0)
    expect(pc.row()?.modelId).toBe('other')
  })

  it('goes with the link, and only then', async () => {
    const pc = computer({ rows: [provider({})] })
    await pc.sync()
    pc.link = null // SumoLink is off or starting
    await pc.sync()
    expect(pc.row()).toBeDefined()
    pc.link = { linked: false } as LinkLinked
    await pc.sync()
    expect(pc.rows.map((p) => p.id)).toEqual(['p1'])
  })

  it('gives each linked computer its own row, name and address', async () => {
    const url = (n: number) => AI.replace('abab', `${n}${n}${n}${n}`)
    const one = (id: number, over: Partial<LinkedComputer> = {}) => ({
      id,
      name: '',
      state: 'connected' as const,
      can_sync: id === 0,
      ai_url: url(id),
      ...over,
    })
    const pc = computer({ link: { computers: [one(0)] } })
    const names = () => pc.rows.map((p) => [p.id, p.name, p.baseUrl])
    await pc.sync()
    pc.selected = 'p1'
    pc.link = {
      ...pc.link,
      computers: [one(0), one(1, { name: 'Studio' }), one(2)],
    } as LinkLinked
    await pc.sync(1)
    expect(names()).toEqual([
      ['sumo-link', 'SumoLink', url(0)],
      ['sumo-link-1', 'Studio', url(1)],
      ['sumo-link-2', 'SumoLink 3', url(2)],
    ])
    expect(pc.selected).toBe('p1') // a second link changes no choice

    // One that is off is not asked, and keeps its row; a new name shows.
    pc.urls = []
    pc.link = {
      ...pc.link,
      computers: [one(1, { name: 'Loft' }), one(2, { state: 'unreachable' })],
    } as LinkLinked
    expect((await pc.sync(2))?.state).toBe('unreachable')
    expect(pc.urls).toEqual([])
    expect(names().map(([id, name]) => `${id} ${name}`)).toEqual([
      'sumo-link-2 SumoLink 3',
      'sumo-link-1 Loft',
    ])
  })

  it('replaces the row an earlier version added', async () => {
    const pc = computer({ rows: [earlier], selected: 'old' })
    await pc.sync()
    expect(pc.rows.map((p) => p.id)).toEqual([LINK_PROVIDER_ID])
    expect(pc.selected).toBe(LINK_PROVIDER_ID)

    const other = computer({ rows: [earlier, provider({})], selected: 'p1' })
    await other.sync()
    expect(other.selected).toBe('p1')
  })

  it('leaves everything as it is while the other computer is too old', async () => {
    const pc = computer({
      rows: [earlier],
      selected: 'old',
      answer: { state: 'old' },
    })
    expect((await pc.sync(0))?.state).toBe('old')
    expect(pc.rows).toEqual([earlier])
    expect(pc.selected).toBe('old')
  })
})

describe('readLinkAssistant', () => {
  const read = (status: number, body: unknown) =>
    readLinkAssistant(AI, (async (url: string) => {
      expect(url).toBe(`${AI}/config`)
      return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch)

  it('tells the states apart', async () => {
    expect(await read(200, { state: 'ready', model: 'm' })).toEqual({
      state: 'ready',
      model: 'm',
    })
    expect((await read(200, { state: 'none' })).state).toBe('none')
    expect((await read(502, { error: 'x' })).state).toBe('unreachable')
    expect((await read(503, { error: 'x' })).state).toBe('old')
    expect((await read(404, {})).state).toBe('old')
    expect((await read(200, { data: [] })).state).toBe('old')
    const down = (async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    expect((await readLinkAssistant(AI, down)).state).toBe('unreachable')
  })

  it('knows its own addresses only', () => {
    expect(isLinkModelUrl(AI)).toBe(true)
    expect(isLinkModelUrl('http://127.0.0.1:8080/v1')).toBe(false)
    expect(isLinkModelUrl('https://example.com/link/x/ai/v1')).toBe(false)
    expect(isLinkModelUrl(undefined)).toBe(false)
  })
})
