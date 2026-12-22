import { describe, expect, it } from 'bun:test'
import { ConsentBroker } from '../../../../src/api/services/consent/broker'
import { isSocialTool } from '../../../../src/api/services/consent/social'

const ASK = {
  kind: 'handoff' as const,
  title: 'Log in to your Amazon account',
  detail: 'Amazon Sign-In\nhttps://www.amazon.com/ap/signin',
  tabId: 12,
}

async function waitingCard(broker: ConsentBroker, conversationId: string) {
  for (let i = 0; i < 50; i++) {
    const [card] = broker.list(conversationId)
    if (card) return card
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('no card')
}

describe('hand-off (login, CAPTCHA)', () => {
  it('waits for Done, and the card names the tab without a task-wide button', async () => {
    const broker = new ConsentBroker()
    broker.beginTask('c1', { message: 'buy it', pageUrls: [] })
    const waiting = broker.handOff('c1', ASK)
    const card = await waitingCard(broker, 'c1')
    expect(card.ask.kind).toBe('handoff')
    expect(card.ask.tabId).toBe(12)
    expect(card.taskWide).toBe(false)
    expect(broker.decide('c1', card.id, 'once')).toBe(true)
    expect(await waiting).toBe('done')
  })

  it('Stop declines, and the Stop button of the run ends it', async () => {
    const broker = new ConsentBroker()
    broker.beginTask('c2', { message: 'x', pageUrls: [] })
    const declined = broker.handOff('c2', ASK)
    broker.decide('c2', (await waitingCard(broker, 'c2')).id, 'deny')
    expect(await declined).toBe('declined')

    const controller = new AbortController()
    const stopped = broker.handOff('c2', ASK, controller.signal)
    await waitingCard(broker, 'c2')
    controller.abort()
    expect(await stopped).toBe('stopped')
  })

  it('keeps waiting when the user switches to Auto (Auto cannot log in for them)', async () => {
    const broker = new ConsentBroker()
    broker.beginTask('c3', { message: 'x', pageUrls: [] })
    const waiting = broker.handOff('c3', ASK)
    const card = await waitingCard(broker, 'c3')
    broker.setMode('c3', 'auto')
    expect(broker.list('c3')).toHaveLength(1)
    broker.decide('c3', card.id, 'once')
    expect(await waiting).toBe('done')
  })

  it('is offered in Social media mode', () => {
    expect(isSocialTool('ask_user_to_take_over')).toBe(true)
  })
})

describe('a server that restarted mid-run', () => {
  it('holds no task until the resumed turn rebuilds it with the chosen mode', () => {
    const broker = new ConsentBroker()
    expect(broker.hasTask('c1')).toBe(false)
    // With no task every step asks (the strictest scope).
    expect(broker.scope('c1').mode ?? 'manual').toBe('manual')
    broker.beginTask('c1', {
      message: 'post my video on X',
      pageUrls: [],
      mode: 'auto',
    })
    expect(broker.hasTask('c1')).toBe(true)
    expect(broker.scope('c1').mode).toBe('auto')
  })
})
