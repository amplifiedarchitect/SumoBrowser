import { describe, expect, it } from 'bun:test'
import type { UIMessage } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import type { ConversationDetail } from '../../../src/lib/conversations/conversation-store'
import {
  cleanSynopsis,
  nameAfterTurn,
  nameConversation,
} from '../../../src/lib/conversations/conversation-synopsis'

describe('conversation synopsis (note 25)', () => {
  it('keeps the title only: one line, no quotes, label or end mark', () => {
    expect(cleanSynopsis('"Cheapest LED light pack."')).toBe(
      'Cheapest LED light pack',
    )
    expect(
      cleanSynopsis('<think>hmm</think>\nTitle: Compare 4K monitors\nmore'),
    ).toBe('Compare 4K monitors')
    const long = cleanSynopsis(`${'word '.repeat(30)}end`)
    expect(long.length).toBeLessThanOrEqual(81)
    expect(long.endsWith('…')).toBe(true)
  })

  it('writes the name once, from the first message', async () => {
    const asked: string[] = []
    const model = new MockLanguageModelV3({
      doGenerate: async (options) => {
        asked.push(JSON.stringify(options.prompt))
        return {
          content: [{ type: 'text', text: '"Cheapest LED light pack"' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        }
      },
    })
    let stored: ConversationDetail = {
      id: 'c1',
      title: 'Find the cheapest LED lights',
      targetType: 'sumo',
      lastMessagedAt: 1,
      createdAt: 1,
      updatedAt: 1,
      messages: [
        {
          id: 'u1',
          role: 'user',
          parts: [{ type: 'text', text: 'Find the cheapest LED lights' }],
        },
        {
          id: 'u2',
          role: 'user',
          parts: [{ type: 'text', text: 'and shipping?' }],
        },
      ] as UIMessage[],
    }
    const store = {
      get: async () => stored,
      setSynopsis: async (_id: string, synopsis: string) => {
        stored = { ...stored, synopsis, title: synopsis }
        return true
      },
    }
    await nameConversation(store, 'c1', {} as never, () => model)
    expect(stored.synopsis).toBe('Cheapest LED light pack')
    expect(asked[0]).toContain('Find the cheapest LED lights')
    expect(asked[0]).not.toContain('and shipping?')
    await nameConversation(store, 'c1', {} as never, () => model)
    expect(asked).toHaveLength(1)
  })

  it('leaves the first message as the name when the model fails', async () => {
    const store = {
      get: async () =>
        ({
          id: 'c2',
          title: 'hi',
          messages: [
            { id: 'u', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
          ],
        }) as unknown as ConversationDetail,
      setSynopsis: async () => {
        throw new Error('should not be called')
      },
    }
    const model = new MockLanguageModelV3({
      doGenerate: async () => {
        throw new Error('model down')
      },
    })
    await nameConversation(store, 'c2', {} as never, () => model)
  })

  it('after a turn, also names up to five older chats that have no name', async () => {
    const rows = new Map<string, ConversationDetail>()
    for (let i = 0; i < 10; i++) {
      const id = `c${i}`
      rows.set(id, {
        id,
        title: i === 9 ? '' : `request ${i}`,
        synopsis: i === 8 ? 'Named already' : undefined,
        targetType: 'sumo',
        lastMessagedAt: 1,
        createdAt: 1,
        updatedAt: 1,
        messages: [
          {
            id: 'u',
            role: 'user',
            parts: [{ type: 'text', text: `request ${i}` }],
          },
        ] as UIMessage[],
      })
    }
    let calls = 0
    const model = new MockLanguageModelV3({
      doGenerate: async () => {
        calls += 1
        return {
          content: [{ type: 'text', text: `Name ${calls}` }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        }
      },
    })
    const store = {
      get: async (id: string) => rows.get(id) ?? null,
      list: async () => [...rows.values()],
      setSynopsis: async (id: string, synopsis: string) => {
        const row = rows.get(id)
        if (row) rows.set(id, { ...row, synopsis, title: synopsis })
        return Boolean(row)
      },
    }
    await nameAfterTurn(store, 'c0', {} as never, () => model)
    // This chat, then five older ones; the named and the empty are skipped.
    expect(calls).toBe(6)
    expect(rows.get('c8')?.synopsis).toBe('Named already')
    expect(rows.get('c9')?.synopsis).toBeUndefined()
    // Two older ones wait for the next turn.
    expect([...rows.values()].filter((r) => !r.synopsis)).toHaveLength(3)
  })
})
