import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { remoteBatch } from '../core/batch'
import { CdpBackend } from './cdp'
import { PHONE_WINDOW_ID, PhoneCdpBackend } from './phone-cdp'

type Call = {
  method: string
  params?: Record<string, unknown>
  sessionId?: string
}

/** A phone: its page targets, which one is on screen, and every call that reached it. */
function fakePhone(
  pages: { targetId: string; url: string }[],
  visible: string,
  frozen: string[] = [],
) {
  const calls: Call[] = []
  let shown = visible
  let sessions = 0
  const sessionTarget = new Map<string, string>()
  const spy = spyOn(CdpBackend.prototype, 'rawSend').mockImplementation(
    async (method, params, sessionId) => {
      calls.push({ method, params, sessionId })
      switch (method) {
        case 'Target.getTargets':
          return {
            targetInfos: [
              ...pages.map((p) => ({
                ...p,
                type: 'page',
                title: p.targetId,
                attached: false,
              })),
              {
                targetId: 'sw',
                type: 'service_worker',
                url: 'https://x/sw.js',
                title: '',
                attached: false,
              },
            ],
          }
        case 'Target.attachToTarget': {
          const id = `s${++sessions}`
          sessionTarget.set(id, String(params?.targetId))
          return { sessionId: id }
        }
        case 'Runtime.evaluate':
          // A frozen background tab never answers.
          if (frozen.includes(sessionTarget.get(String(sessionId)) ?? '')) {
            return new Promise(() => {})
          }
          return {
            result: {
              value:
                sessionTarget.get(String(sessionId)) === shown
                  ? 'visible'
                  : 'hidden',
            },
          }
        case 'Target.createTarget': {
          const targetId = `new${pages.length}`
          pages.push({ targetId, url: String(params?.url) })
          return { targetId }
        }
        default:
          return {}
      }
    },
  )
  /** The user moves to another tab. */
  const show = (targetId: string) => {
    shown = targetId
  }
  return { calls, spy, show }
}

describe('PhoneCdpBackend', () => {
  let phone: PhoneCdpBackend
  let spy: ReturnType<typeof fakePhone>['spy'] | undefined

  beforeEach(() => {
    phone = new PhoneCdpBackend({ port: 1 })
  })
  afterEach(() => spy?.mockRestore())

  it('lists the page targets as tabs of one window, with stable tab ids', async () => {
    const fake = fakePhone(
      [{ targetId: 'a', url: 'https://youtube.com/' }],
      'a',
    )
    spy = fake.spy
    const first = (await phone.Browser.getTabs()).tabs
    const again = (await phone.Browser.getTabs()).tabs
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({
      targetId: 'a',
      isActive: true,
      windowId: PHONE_WINDOW_ID,
      index: 0,
    })
    expect(again[0].tabId).toBe(first[0].tabId)
  })

  it('takes the visible page as the active tab', async () => {
    const fake = fakePhone(
      [
        { targetId: 'a', url: 'https://a/' },
        { targetId: 'b', url: 'https://b/' },
      ],
      'b',
    )
    spy = fake.spy
    const { tab } = await phone.Browser.getActiveTab()
    expect(tab?.targetId).toBe('b')
  })

  it('does not wait for a frozen background tab: the visible page answers', async () => {
    const fake = fakePhone(
      [
        { targetId: 'a', url: 'https://a/' },
        { targetId: 'b', url: 'https://b/' },
        { targetId: 'c', url: 'https://c/' },
      ],
      'b',
      ['a', 'c'],
    )
    spy = fake.spy
    const started = performance.now()
    expect((await phone.Browser.getActiveTab()).tab?.targetId).toBe('b')
    // And again, when the frozen tabs' sessions are the kept ones.
    await new Promise((resolve) => setTimeout(resolve, 1600))
    expect((await phone.Browser.getActiveTab()).tab?.targetId).toBe('b')
    expect(performance.now() - started).toBeLessThan(2500)
  })

  it('asks again through the sessions it kept: no new session, the question beside the list', async () => {
    const pages = [
      { targetId: 'a', url: 'https://a/' },
      { targetId: 'b', url: 'https://b/' },
    ]
    const fake = fakePhone(pages, 'b')
    spy = fake.spy
    await phone.Browser.getActiveTab()
    const attachedFirst = fake.calls.filter(
      (c) => c.method === 'Target.attachToTarget',
    ).length
    expect(attachedFirst).toBe(2)

    // The first answer has aged out (the next step of a run comes seconds later).
    ;(phone as unknown as { active: null }).active = null
    fake.calls.length = 0
    const { tab } = await phone.Browser.getActiveTab()
    expect(tab?.targetId).toBe('b')
    expect(fake.calls.map((c) => c.method)).toEqual([
      'Runtime.evaluate',
      'Runtime.evaluate',
      'Target.getTargets',
    ])
  })

  it('closes the kept session of a page that is gone, and asks a new page', async () => {
    const pages = [
      { targetId: 'a', url: 'https://a/' },
      { targetId: 'b', url: 'https://b/' },
    ]
    const fake = fakePhone(pages, 'b')
    spy = fake.spy
    await phone.Browser.getActiveTab()

    pages.splice(0, 1, { targetId: 'c', url: 'https://c/' })
    ;(phone as unknown as { active: null }).active = null
    fake.calls.length = 0
    const { tab } = await phone.Browser.getActiveTab()
    expect(tab?.targetId).toBe('b')
    const detached = fake.calls.filter(
      (c) => c.method === 'Target.detachFromTarget',
    )
    expect(detached.map((c) => c.params?.sessionId)).toEqual(['s1'])
    const attached = fake.calls.filter(
      (c) => c.method === 'Target.attachToTarget',
    )
    expect(attached.map((c) => c.params?.targetId)).toEqual(['c'])
  })

  it('opens a tab with Target.createTarget, and that tab is the active one', async () => {
    const fake = fakePhone(
      [
        { targetId: 'a', url: 'https://a/' },
        { targetId: 'b', url: 'https://b/' },
      ],
      'a',
    )
    spy = fake.spy
    const { tab } = await phone.Browser.createTab({
      url: 'https://news.ycombinator.com/',
      background: true,
    })
    expect(
      fake.calls.find((c) => c.method === 'Target.createTarget')?.params,
    ).toEqual({
      url: 'https://news.ycombinator.com/',
    })
    expect(tab).toMatchObject({
      url: 'https://news.ycombinator.com/',
      isActive: true,
    })
  })

  describe('a run works in its own page', () => {
    const opened = (calls: Call[]) =>
      calls.filter((c) => c.method === 'Target.createTarget').length
    const navigations = (calls: Call[]) =>
      calls.filter((c) => c.method === 'Page.navigate')
    const activated = (calls: Call[]) =>
      calls.filter((c) => c.method === 'Target.activateTarget')
    const active = async () => (await phone.Browser.getActiveTab()).tab
    const twoTabs = () => [
      { targetId: 'a', url: 'https://a/' },
      { targetId: 'b', url: 'https://b/' },
    ]

    it("loads the run's next page in its first one", async () => {
      const fake = fakePhone([{ targetId: 'a', url: 'https://a/' }], 'new1')
      spy = fake.spy
      phone.runStarted()
      const first = (await phone.Browser.createTab({ url: 'https://one/' })).tab
      const second = (await phone.Browser.createTab({ url: 'https://two/' }))
        .tab
      expect(opened(fake.calls)).toBe(1)
      expect(navigations(fake.calls)).toEqual([
        expect.objectContaining({ params: { url: 'https://two/' } }),
      ])
      expect(second).toMatchObject({
        targetId: first.targetId,
        tabId: first.tabId,
        url: 'https://two/',
        isActive: true,
      })
    })

    it('opens a new page for the next run', async () => {
      const fake = fakePhone([{ targetId: 'a', url: 'https://a/' }], 'new1')
      spy = fake.spy
      phone.runStarted()
      await phone.Browser.createTab({ url: 'https://one/' })
      phone.runEnded()
      phone.runStarted()
      await phone.Browser.createTab({ url: 'https://two/' })
      expect(opened(fake.calls)).toBe(2)
      expect(navigations(fake.calls)).toHaveLength(0)
    })

    it('stays in its page once the user moved to another', async () => {
      const fake = fakePhone(twoTabs(), 'a')
      spy = fake.spy
      phone.runStarted()
      await phone.Browser.createTab({ url: 'https://one/' })
      fake.show('b')
      await new Promise((resolve) => setTimeout(resolve, 1600))
      expect((await active())?.targetId).toBe('new2')
      await phone.Browser.createTab({ url: 'https://two/' })
      expect(opened(fake.calls)).toBe(1)
      expect(navigations(fake.calls)).toHaveLength(1)
      expect(activated(fake.calls)).toHaveLength(0)
      expect((await active())?.targetId).toBe('new2')
    })

    it('starts in the page in front, and keeps it when the user leaves', async () => {
      const fake = fakePhone(twoTabs(), 'b')
      spy = fake.spy
      phone.runStarted()
      expect((await active())?.targetId).toBe('b')
      fake.show('a')
      await new Promise((resolve) => setTimeout(resolve, 1600))
      expect((await active())?.targetId).toBe('b')
    })

    it('starts in the page it was asked for in, though the user has left it', async () => {
      const fake = fakePhone(twoTabs(), 'b')
      spy = fake.spy
      phone.runStarted('https://a/')
      expect((await active())?.targetId).toBe('a')
      // An address that no page has: the one in front.
      phone.runStarted('https://gone/')
      expect((await active())?.targetId).toBe('b')
    })

    it('asks no page whether it is on screen after the start', async () => {
      const fake = fakePhone(twoTabs(), 'b')
      spy = fake.spy
      phone.runStarted()
      await active()
      fake.calls.length = 0
      await phone.Browser.getTabs()
      await active()
      expect(fake.calls.map((c) => c.method)).toEqual([
        'Target.getTargets',
        'Target.getTargets',
      ])
    })

    it('works in the tab made for it, not in the one in front', async () => {
      const workTab = 'about:blank#sumo-1'
      const fake = fakePhone(
        [...twoTabs(), { targetId: 'w', url: workTab }],
        'a',
      )
      spy = fake.spy
      phone.runStarted(workTab)
      expect((await active())?.targetId).toBe('w')
      await phone.Browser.createTab({ url: 'https://one/' })
      expect(opened(fake.calls)).toBe(0)
      expect(navigations(fake.calls)).toHaveLength(1)
    })

    it("has no page, and never the user's, when its own is gone", async () => {
      const pages = twoTabs()
      const fake = fakePhone(pages, 'a')
      spy = fake.spy
      phone.runStarted('about:blank#sumo-gone')
      expect(await active()).toBeUndefined()
      const { tab } = await phone.Browser.createTab({ url: 'https://one/' })
      expect((await active())?.targetId).toBe(tab.targetId)
      pages.pop()
      expect(await active()).toBeUndefined()
    })

    it('goes on in the page it acts in, and back when that one closes', async () => {
      const pages = twoTabs()
      const fake = fakePhone(pages, 'a')
      spy = fake.spy
      phone.runStarted()
      await active()
      const { sessionId } = await phone.Target.attachToTarget({
        targetId: 'b',
        flatten: true,
      })
      await phone.session(sessionId).Runtime.evaluate({ expression: '1' })
      expect((await active())?.targetId).toBe('a')
      await phone.session(sessionId).Input.insertText({ text: 'x' })
      expect((await active())?.targetId).toBe('b')
      pages.pop()
      expect((await active())?.targetId).toBe('a')
    })

    it("opens beside another open in flight (a script's parallel opens)", async () => {
      const fake = fakePhone([{ targetId: 'a', url: 'https://a/' }], 'new1')
      spy = fake.spy
      phone.runStarted()
      await phone.Browser.createTab({ url: 'https://one/' })
      await Promise.all([
        phone.Browser.createTab({ url: 'https://two/' }),
        phone.Browser.createTab({ url: 'https://three/' }),
      ])
      expect(opened(fake.calls)).toBe(2)
      expect(navigations(fake.calls)).toHaveLength(1)
    })

    it('brings a tab forward only for a user who watches the run', async () => {
      const fake = fakePhone(
        [...twoTabs(), { targetId: 'c', url: 'https://c/' }],
        'a',
      )
      spy = fake.spy
      phone.runStarted()
      await phone.Browser.activateTab({ targetId: 'a' })
      expect(activated(fake.calls)).toHaveLength(0)
      await phone.Browser.activateTab({ targetId: 'b' })
      expect(activated(fake.calls)).toHaveLength(1)
      // The user is in c: the run changes to a, and nothing moves on screen.
      fake.show('c')
      await phone.Browser.activateTab({ targetId: 'a' })
      expect(activated(fake.calls)).toHaveLength(1)
      expect((await active())?.targetId).toBe('a')
    })
  })

  it('has one window and refuses to close it', async () => {
    spy = fakePhone([{ targetId: 'a', url: 'https://a/' }], 'a').spy
    const { windows } = await phone.Browser.getWindows()
    expect(windows).toEqual([
      expect.objectContaining({
        windowId: PHONE_WINDOW_ID,
        isActive: true,
        isVisible: true,
        tabCount: 1,
      }),
    ])
    expect((await phone.Browser.createWindow({})).window.windowId).toBe(
      PHONE_WINDOW_ID,
    )
    await expect(
      phone.Browser.closeWindow({ windowId: PHONE_WINDOW_ID }),
    ).rejects.toThrow('one window')
  })

  it('closes a tab by its target and makes groups a no-op', async () => {
    const fake = fakePhone([{ targetId: 'a', url: 'https://a/' }], 'a')
    spy = fake.spy
    const { tabs } = await phone.Browser.getTabs()
    await phone.Browser.closeTab({ tabId: tabs[0].tabId })
    expect(
      fake.calls.find((c) => c.method === 'Target.closeTarget')?.params,
    ).toEqual({ targetId: 'a' })
    await phone.Browser.addTabsToGroup({
      groupId: 'g',
      tabIds: [tabs[0].tabId],
    })
    expect(fake.calls.some((c) => c.method === 'Browser.addTabsToGroup')).toBe(
      false,
    )
  })

  it('sends standard and session-scoped calls to the phone unchanged', async () => {
    const fake = fakePhone([], 'none')
    spy = fake.spy
    await phone.rawSend('Browser.getVersion')
    await phone.rawSend('Browser.getTabs', {}, 'session-1')
    expect(fake.calls.map((c) => c.method)).toEqual([
      'Browser.getVersion',
      'Browser.getTabs',
    ])
  })

  describe('a chain of calls in one trip (core/batch.ts)', () => {
    it('sends the steps as one call on the session and gives their answers', async () => {
      const calls: Call[] = []
      spy = spyOn(CdpBackend.prototype, 'rawSend').mockImplementation(
        async (method, params, sessionId) => {
          calls.push({ method, params, sessionId })
          return { steps: [{ result: { object: { objectId: 'el' } } }] }
        },
      )
      const run = remoteBatch(phone.session('s1'))
      const steps = [
        { method: 'DOM.resolveNode', params: { backendNodeId: 7 } },
      ]
      expect(await run?.(steps)).toEqual([
        { result: { object: { objectId: 'el' } } },
      ])
      expect(calls).toEqual([
        { method: 'SumoLink.batch', params: { steps }, sessionId: 's1' },
      ])
    })

    it('an older phone app: no batch, and not asked again on this connection', async () => {
      let asked = 0
      spy = spyOn(CdpBackend.prototype, 'rawSend').mockImplementation(
        async () => {
          asked++
          throw new Error("CDP error: 'SumoLink.batch' wasn't found")
        },
      )
      const run = remoteBatch(phone.session('s1'))
      expect(await run?.([{ method: 'Page.getFrameTree' }])).toBeUndefined()
      expect(await run?.([{ method: 'Page.getFrameTree' }])).toBeUndefined()
      expect(asked).toBe(1)
    })

    it("any other failure is the caller's to handle", async () => {
      spy = spyOn(CdpBackend.prototype, 'rawSend').mockImplementation(
        async () => {
          throw new Error('CDP request timeout: SumoLink.batch (id=4)')
        },
      )
      const run = remoteBatch(phone.session('s1'))
      await expect(run?.([{ method: 'Page.getFrameTree' }])).rejects.toThrow(
        'timeout',
      )
    })
  })
})
