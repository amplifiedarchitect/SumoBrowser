import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UIMessage } from 'ai'
import { DbConversationStore } from '../../../src/lib/conversations/conversation-store'
import { closeDb, initializeDb } from '../../../src/lib/db'

describe('DbConversationStore', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    closeDb()
    await Promise.all(
      tempDirs.map((dir) => rm(dir, { recursive: true, force: true })),
    )
    tempDirs.length = 0
  })

  test('round-trips the full message blob through get', async () => {
    const store = createStore()
    const messages = [userMessage('u1', 'hello'), assistantMessage('a1', 'hi')]
    await store.save({ id: CONVERSATION_ID, messages, targetType: 'sumo' })

    const detail = await store.get(CONVERSATION_ID)
    expect(detail?.messages).toEqual(messages)
    expect(detail?.targetType).toBe('sumo')
    expect(await store.get('00000000-0000-4000-8000-0000000000ff')).toBeNull()
  })

  test('reads a user message saved in its sent form back as the typed text', async () => {
    const store = createStore()
    const sent =
      '## Browser Context\n**Active Tab:** Example\n\n---\n\n<USER_QUERY>\nopen youtube\nand search lofi\n</USER_QUERY>'
    await store.save({
      id: CONVERSATION_ID,
      messages: [
        userMessage('u1', sent),
        assistantMessage('a1', 'done <USER_QUERY>\nkept\n</USER_QUERY>'),
        userMessage('u2', 'play the first one'),
      ],
      targetType: 'sumo',
    })

    const detail = await store.get(CONVERSATION_ID)
    expect(detail?.messages.map((m) => m.parts[0])).toEqual([
      { type: 'text', text: 'open youtube\nand search lofi' },
      { type: 'text', text: 'done <USER_QUERY>\nkept\n</USER_QUERY>' },
      { type: 'text', text: 'play the first one' },
    ])
  })

  test('list returns summaries without the message blob, newest first', async () => {
    const store = createStore()
    await store.save({
      id: idFor(1),
      messages: [userMessage('u1', 'first')],
      targetType: 'sumo',
    })
    await sleep(5)
    await store.save({
      id: idFor(2),
      messages: [userMessage('u2', 'second')],
      targetType: 'sumo',
    })

    const summaries = await store.list()
    expect(summaries.map((s) => s.id)).toEqual([idFor(2), idFor(1)])
    expect('messages' in summaries[0]).toBe(false)
    expect(summaries[0].lastUserMessage).toBe('second')
  })

  test('save upserts messages while preserving createdAt', async () => {
    const store = createStore()
    const first = await store.save({
      id: CONVERSATION_ID,
      messages: [userMessage('u1', 'one')],
      targetType: 'sumo',
    })
    await sleep(5)
    const second = await store.save({
      id: CONVERSATION_ID,
      messages: [userMessage('u1', 'one'), assistantMessage('a1', 'two')],
      targetType: 'sumo',
    })

    expect(second.createdAt).toBe(first.createdAt)
    expect(second.updatedAt).toBeGreaterThan(first.updatedAt)
    expect(second.lastMessagedAt).toBeGreaterThan(first.lastMessagedAt)
    expect((await store.get(CONVERSATION_ID))?.messages).toHaveLength(2)
  })

  test('lastUserMessage reflects the most recent user turn', async () => {
    const store = createStore()
    await store.save({
      id: CONVERSATION_ID,
      messages: [
        userMessage('u1', 'q1'),
        assistantMessage('a1', 'ans1'),
        userMessage('u2', 'q2'),
        assistantMessage('a2', 'ans2'),
      ],
      targetType: 'sumo',
    })

    const summaries = await store.list()
    expect(summaries[0].lastUserMessage).toBe('q2')
  })

  test('save persists agent metadata for acp display copies', async () => {
    const store = createStore()
    await store.save({
      id: CONVERSATION_ID,
      messages: [userMessage('u1', 'run this'), assistantMessage('a1', 'ok')],
      targetType: 'claude',
      agentId: 'agent-1',
    })
    // A later ACP turn overwrites with the full in-memory thread.
    await store.save({
      id: CONVERSATION_ID,
      messages: [
        userMessage('u1', 'run this'),
        assistantMessage('a1', 'ok'),
        userMessage('u2', 'next'),
      ],
      targetType: 'claude',
      agentId: 'agent-1',
    })

    const detail = await store.get(CONVERSATION_ID)
    expect(detail?.messages.map((m) => m.id)).toEqual(['u1', 'a1', 'u2'])
    expect(detail?.targetType).toBe('claude')
    expect(detail?.agentId).toBe('agent-1')
  })

  test('save preserves an explicit lastMessagedAt for imports', async () => {
    const store = createStore()
    await store.save({
      id: CONVERSATION_ID,
      messages: [userMessage('u1', 'legacy')],
      targetType: 'sumo',
      lastMessagedAt: 12345,
    })

    const summaries = await store.list()
    expect(summaries[0]?.lastMessagedAt).toBe(12345)
  })

  test('insertIfAbsent inserts when absent and skips when present', async () => {
    const store = createStore()

    expect(
      await store.insertIfAbsent({
        id: CONVERSATION_ID,
        messages: [userMessage('u1', 'hi')],
        targetType: 'sumo',
      }),
    ).not.toBeNull()
    expect(
      await store.insertIfAbsent({
        id: CONVERSATION_ID,
        messages: [userMessage('u2', 'again')],
        targetType: 'sumo',
      }),
    ).toBeNull()

    const detail = await store.get(CONVERSATION_ID)
    expect(detail?.messages.map((message) => message.id)).toEqual(['u1'])
  })

  test('delete removes the record', async () => {
    const store = createStore()
    await store.save({
      id: CONVERSATION_ID,
      messages: [userMessage('u1', 'hello')],
      targetType: 'sumo',
    })

    expect(await store.delete(CONVERSATION_ID)).toBe(true)
    expect(await store.delete(CONVERSATION_ID)).toBe(false)
    expect(await store.get(CONVERSATION_ID)).toBeNull()
  })

  test('history survives closing and reopening the database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sumo-conversations-durable-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'db', 'sumo.sqlite')
    const messages = [userMessage('u1', 'persist me')]

    const first = initializeDb({ dbPath })
    await new DbConversationStore({ db: first.db }).save({
      id: CONVERSATION_ID,
      messages,
      targetType: 'sumo',
    })
    closeDb()

    const reopened = initializeDb({ dbPath })
    const detail = await new DbConversationStore({ db: reopened.db }).get(
      CONVERSATION_ID,
    )
    expect(detail?.messages).toEqual(messages)
  })

  test('names a chat by its first message, then by its synopsis (note 25)', async () => {
    const store = createStore()
    await store.save({
      id: CONVERSATION_ID,
      messages: [
        userMessage('u1', 'Find the cheapest\n100-pack of LED lights'),
        assistantMessage('a1', 'Walmart has one for $9'),
        userMessage('u2', 'and the second one?'),
      ],
      targetType: 'sumo',
    })
    const [listed] = await store.list()
    expect(listed?.title).toBe('Find the cheapest 100-pack of LED lights')
    expect(listed?.lastUserMessage).toBe('and the second one?')

    expect(
      await store.setSynopsis(CONVERSATION_ID, 'Cheapest LED light pack'),
    ).toBe(true)
    expect(await store.setSynopsis(idFor(9), 'gone')).toBe(false)
    // A later turn keeps the name.
    await store.save({
      id: CONVERSATION_ID,
      messages: [
        userMessage('u1', 'Find the cheapest'),
        userMessage('u3', 'thanks'),
      ],
      targetType: 'sumo',
    })
    const [named] = await store.list()
    expect(named?.title).toBe('Cheapest LED light pack')
    expect((await store.get(CONVERSATION_ID))?.synopsis).toBe(
      'Cheapest LED light pack',
    )
  })

  test("lists one phone's chats, and keeps a chat its phone's (note 24)", async () => {
    const store = createStore()
    await store.save({
      id: idFor(1),
      messages: [userMessage('u', 'desk')],
      targetType: 'sumo',
    })
    await store.save({
      id: idFor(2),
      messages: [userMessage('u', 'a')],
      targetType: 'sumo',
      deviceId: 'phone-a',
    })
    await store.save({
      id: idFor(3),
      messages: [userMessage('u', 'b')],
      targetType: 'sumo',
      deviceId: 'phone-b',
    })
    // Continued from the desktop, it stays phone-a's.
    await store.save({
      id: idFor(2),
      messages: [userMessage('u', 'a'), userMessage('v', 'more')],
      targetType: 'sumo',
    })

    expect(
      (await store.list({ deviceId: 'phone-a' })).map((c) => c.id),
    ).toEqual([idFor(2)])
    expect(await store.list()).toHaveLength(3)
    expect((await store.get(idFor(3)))?.deviceId).toBe('phone-b')
    expect((await store.get(idFor(1)))?.deviceId).toBeUndefined()
  })

  test('names chats saved before 12-16 by their first message', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sumo-conversations-test-'))
    tempDirs.push(dir)
    const handle = initializeDb({ dbPath: join(dir, 'db', 'sumo.sqlite') })
    const store = new DbConversationStore({ db: handle.db })
    await store.save({
      id: CONVERSATION_ID,
      messages: [
        userMessage(
          'u1',
          '## Browser Context\n\n<USER_QUERY>\nopen youtube\n</USER_QUERY>',
        ),
        userMessage('u2', 'play it'),
      ],
      targetType: 'sumo',
    })
    handle.sqlite.exec('UPDATE conversations SET first_user_message = NULL')
    const fresh = new DbConversationStore({ db: handle.db })
    const [listed] = await fresh.list()
    expect(listed?.title).toBe('open youtube')
  })

  function createStore(): DbConversationStore {
    const dir = mkdtempSync(join(tmpdir(), 'sumo-conversations-test-'))
    tempDirs.push(dir)
    const handle = initializeDb({ dbPath: join(dir, 'db', 'sumo.sqlite') })
    return new DbConversationStore({ db: handle.db })
  }
})

const CONVERSATION_ID = '00000000-0000-4000-8000-000000000001'

function idFor(n: number): string {
  return `00000000-0000-4000-8000-00000000000${n}`
}

function userMessage(id: string, text: string): UIMessage {
  return { id, role: 'user', parts: [{ type: 'text', text }] }
}

function assistantMessage(id: string, text: string): UIMessage {
  return { id, role: 'assistant', parts: [{ type: 'text', text }] }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
