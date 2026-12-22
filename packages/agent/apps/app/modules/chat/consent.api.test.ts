import { afterEach, describe, expect, it, mock } from 'bun:test'
import {
  answerConsent,
  fetchPendingConsent,
  type PendingConsent,
  taskButtonLabel,
} from './consent.api'

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

function pending(ask: PendingConsent['ask']): PendingConsent {
  return { id: 'a1', conversationId: 'c1', ask, taskWide: true, createdAt: 0 }
}

describe('consent api', () => {
  it('lists the waiting steps of one chat', async () => {
    const calls: string[] = []
    globalThis.fetch = mock(async (url: string | URL | Request) => {
      calls.push(String(url))
      return Response.json({
        pending: [pending({ kind: 'open', title: 't', detail: 'd' })],
      })
    }) as unknown as typeof fetch
    const list = await fetchPendingConsent('c 1', 'http://127.0.0.1:9')
    expect(calls).toEqual(['http://127.0.0.1:9/chat/c%201/consent'])
    expect(list).toHaveLength(1)
  })

  it('sends the answer as JSON to that step', async () => {
    let sent: RequestInit | undefined
    globalThis.fetch = mock(
      async (_url: string | URL | Request, init?: RequestInit) => {
        sent = init
        return Response.json({ success: true })
      },
    ) as unknown as typeof fetch
    expect(await answerConsent('c1', 'a1', 'deny', 'http://x')).toBe(true)
    expect(sent?.method).toBe('POST')
    expect(sent?.body).toBe('{"choice":"deny"}')
  })

  it('names what a task-wide OK covers', () => {
    expect(
      taskButtonLabel(
        pending({ kind: 'open', title: '', detail: '', site: 'bestbuy.com' }),
      ),
    ).toBe('Allow bestbuy.com for this task')
    expect(
      taskButtonLabel(
        pending({ kind: 'input', title: '', detail: '', site: 'play2048.co' }),
      ),
    ).toBe('Allow on play2048.co for this task')
  })
})
