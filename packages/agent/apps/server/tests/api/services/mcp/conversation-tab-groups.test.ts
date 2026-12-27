import { describe, expect, it } from 'bun:test'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import type { ActiveConversationRun } from '../../../../src/api/services/conversation-runs'
import {
  ConversationTabGroups,
  memoryGroupTitles,
} from '../../../../src/api/services/mcp/conversation-tab-groups'

// Tab 900 is the assistant's own page (chrome-extension://): it has no page
// id, only a Chrome tab id. Tab 501 sits in another window.
describe('ConversationTabGroups', () => {
  it('starts the group with the tab the chat was sent from, and opens new tabs in it', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const run = activeRun('conversation-1', { homeTabIds: [900] })

    const placement = await groups.placementFor(run)

    expect(placement).toEqual({
      defaultTabGroupId: 'group-1',
      defaultWindowId: 7,
    })
    expect(fixture.groups[0]?.tabIds).toEqual([900])
    expect(fixture.groups[0]?.title).toBe('sumo/research')
    // Same run again: no second group, only the per-step membership check.
    const calls = fixture.calls.length
    expect(await groups.placementFor(run)).toEqual(placement)
    expect(fixture.calls.slice(calls).map((call) => call.method)).toEqual([
      'list',
    ])
  })

  it('gives no placement to hidden runs or runs without a start tab', async () => {
    const groups = new ConversationTabGroups(browserFixture().session)
    expect(
      await groups.placementFor(
        activeRun('c', { homeTabIds: [900], panelsVisible: false }),
      ),
    ).toBeUndefined()
    expect(await groups.placementFor(activeRun('c'))).toBeUndefined()
  })

  it('joins tabs opened outside the group and skips ones already in it', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const run = activeRun('conversation-2', { homeTabIds: [900] })
    await groups.placementFor(run)
    fixture.pages[1].groupId = 'group-1'
    fixture.groups[0]?.tabIds.push(102)

    groups.addCreatedPages(run, [2, 3])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 102, 103]),
    )
    expect(fixture.calls.filter((call) => call.method === 'add')).toEqual([
      expect.objectContaining({ groupId: 'group-1', tabIds: [103] }),
    ])
  })

  it('repairs the group after the user deletes it', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const run = activeRun('conversation-3', { homeTabIds: [900] })
    await groups.placementFor(run)
    fixture.groups.length = 0

    groups.addCreatedPages(run, [3])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 103]),
    )
    expect(fixture.groups[0]?.groupId).toBe('group-2')
  })

  it('linked tabs join, unlinked tabs leave and are no longer driven', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const run = activeRun('conversation-4', { homeTabIds: [900] })
    await groups.placementFor(run)

    groups.setLinkedTabs('conversation-4', [101, 501])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 101, 501]),
    )
    // 501 sat in another window: it moved to the group's window to join.
    expect(fixture.calls).toContainEqual({
      method: 'move',
      tabId: 501,
      windowId: 7,
    })
    expect(fixture.tabs.find((tab) => tab.tabId === 501)?.windowId).toBe(7)
    expect(groups.isUnlinked('conversation-4', 101)).toBe(false)

    groups.setLinkedTabs('conversation-4', [501])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 501]),
    )
    expect(groups.isUnlinked('conversation-4', 101)).toBe(true)
    expect(groups.isUnlinked('other-conversation', 101)).toBe(false)

    groups.setLinkedTabs('conversation-4', [101])
    expect(groups.isUnlinked('conversation-4', 101)).toBe(false)
  })

  it("a panel in another tab changes only its own links, never the run's tabs", async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const run = activeRun('two-panels', { homeTabIds: [900] })
    await groups.placementFor(run)
    groups.setLinkedTabs('two-panels', [900, 101], [900])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 101]),
    )

    // The panel of tab 501, where the user opened the chat from history, links 102.
    groups.setLinkedTabs('two-panels', [501, 102], [501])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 101, 102]),
    )
    expect(groups.isUnlinked('two-panels', 900)).toBe(false)
    expect(groups.isUnlinked('two-panels', 101)).toBe(false)

    groups.setLinkedTabs('two-panels', [501], [501, 102])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 101]),
    )
    expect(groups.isUnlinked('two-panels', 102)).toBe(true)
  })

  it('a tab opened by hand leaves the group; a tab the run opened during a step stays', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const run = activeRun('conversation-5', { homeTabIds: [900] })
    await groups.placementFor(run)

    // During a step, a link the run clicked opened tab 102 inside the group.
    fixture.groups[0]?.tabIds.push(102)
    groups.adoptOpened(run)
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Between steps, the user opened tab 103 from a run tab: Chrome put it inside.
    fixture.groups[0]?.tabIds.push(103)

    await groups.placementFor(run)
    expect(fixture.groups[0]?.tabIds).toEqual([900, 102])
    expect(fixture.calls.filter((call) => call.method === 'remove')).toEqual([
      expect.objectContaining({ tabIds: [103] }),
    ])
  })

  it("a conversation keeps only the tabs its own runs opened, never another's (item 17 j)", async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const a = activeRun('a', { homeTabIds: [900] })
    const b = activeRun('b', { homeTabIds: [101] })
    await groups.placementFor(a)
    await groups.placementFor(b)

    // a's run opened tab 102; a link b's run clicked opened 103 in b's group.
    groups.addCreatedPages(a, [2])
    fixture.groups[1]?.tabIds.push(103)
    groups.adoptOpened(b)
    // b's start tab as a "created" page (its first open loaded there) is not opened.
    groups.addCreatedPages(b, [1])
    await eventually(() => {
      expect(groups.openedTabs('a')).toEqual([102])
      expect(groups.openedTabs('b')).toEqual([103])
    })

    // Unlinked in the assistant window: no longer the conversation's.
    groups.setLinkedTabs('a', [102])
    groups.setLinkedTabs('a', [])
    expect(groups.openedTabs('a')).toEqual([])
  })

  it('two runs in one window get two colors, blue first (item 17 k)', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    await groups.placementFor(activeRun('a', { homeTabIds: [900] }))
    await groups.placementFor(activeRun('b', { homeTabIds: [101] }))
    expect(fixture.groups.map((group) => group.color)).toEqual([
      'blue',
      'green',
    ])
  })

  it('follows its group to another window, under a new id too (item 17 l)', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const run = activeRun('drag', { homeTabIds: [900] })
    await groups.placementFor(run)
    groups.addCreatedPages(run, [2])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 102]),
    )
    await groups.placementFor(run)

    // He dragged the group header out: a new window (8) holds the whole group.
    const moved = fixture.groups[0]
    if (!moved) throw new Error('no group')
    moved.groupId = 'group-moved'
    moved.windowId = 8
    for (const tab of fixture.tabs) {
      if (tab.tabId === 900 || tab.tabId === 102) tab.windowId = 8
    }

    expect(await groups.placementFor(run)).toEqual({
      defaultTabGroupId: 'group-moved',
      defaultWindowId: 8,
    })
    expect(fixture.groups).toHaveLength(1)
    expect(fixture.groups[0]?.tabIds).toEqual([900, 102])
    expect(groups.isUnlinked('drag', 102)).toBe(false)
  })

  it('a tab dragged out of the group leaves the conversation and is not pulled back (item 17 m)', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    const run = activeRun('out', { homeTabIds: [900] })
    await groups.placementFor(run)
    groups.addCreatedPages(run, [2])
    await eventually(() => expect(groups.openedTabs('out')).toEqual([102]))
    await groups.placementFor(run)

    const group = fixture.groups[0]
    if (!group) throw new Error('no group')
    group.tabIds = [900] // the user dragged tab 102 out
    await groups.placementFor(run)
    expect(groups.isUnlinked('out', 102)).toBe(true)
    expect(groups.openedTabs('out')).toEqual([])

    // The run opens another tab: 102 stays out.
    groups.addCreatedPages(run, [3])
    await eventually(() => expect(group.tabIds).toEqual([900, 103]))

    // The start tab dragged out: no longer the run's; a new run from it takes it back.
    group.tabIds = [103]
    await groups.placementFor(run)
    expect(groups.isUnlinked('out', 900)).toBe(true)
    await groups.placementFor({ ...run, runId: 'run-2' })
    expect(groups.isUnlinked('out', 900)).toBe(false)
    expect(group.tabIds).toContain(900)
  })

  it('after a restart, a tab attached to the conversation joins its group from before', async () => {
    const fixture = browserFixture()
    const titles = memoryGroupTitles()
    const before = new ConversationTabGroups(fixture.session, titles)
    await before.placementFor(activeRun('kept', { homeTabIds: [900] }))
    expect(fixture.groups[0]?.tabIds).toEqual([900])

    // Sumo restarted: Chrome brought the group back, the server forgot it.
    const after = new ConversationTabGroups(fixture.session, titles)
    expect(after.groupTitle('kept')).toBe('sumo/research')
    after.setLinkedTabs('kept', [101])
    await eventually(() =>
      expect(fixture.groups[0]?.tabIds).toEqual([900, 101]),
    )
    expect(fixture.groups).toHaveLength(1)
  })

  it('a run after a restart uses its group from before, under the same name', async () => {
    const fixture = browserFixture()
    const titles = memoryGroupTitles()
    const before = new ConversationTabGroups(fixture.session, titles)
    await before.placementFor(activeRun('kept', { homeTabIds: [900] }))

    const after = new ConversationTabGroups(fixture.session, titles)
    const placement = await after.placementFor(
      activeRun('kept', {
        runId: 'run-9',
        homeTabIds: [900],
        tabGroup: { title: 'sumo/a-later-message', colorKey: 'sumo' },
      }),
    )
    expect(placement?.defaultTabGroupId).toBe('group-1')
    expect(fixture.groups).toHaveLength(1)
    expect(fixture.groups[0]?.title).toBe('sumo/research')

    // Its group closed: the next one keeps the conversation's name.
    fixture.groups.length = 0
    const fresh = new ConversationTabGroups(fixture.session, titles)
    await fresh.placementFor(
      activeRun('kept', {
        homeTabIds: [900],
        tabGroup: { title: 'sumo/a-later-message', colorKey: 'sumo' },
      }),
    )
    expect(fixture.groups[0]?.title).toBe('sumo/research')
  })

  it('never takes the same-named group of another conversation after a restart', async () => {
    const fixture = browserFixture()
    const titles = memoryGroupTitles()
    const before = new ConversationTabGroups(fixture.session, titles)
    await before.placementFor(activeRun('one', { homeTabIds: [900] }))
    titles.set('two', 'sumo/research')

    const after = new ConversationTabGroups(fixture.session, titles)
    await after.placementFor(activeRun('one', { homeTabIds: [900] }))
    after.setLinkedTabs('two', [102])
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(fixture.groups).toHaveLength(1)
    expect(fixture.groups[0]?.tabIds).toEqual([900])
  })

  it("finds a conversation's tabs again when its group came back with new ids", async () => {
    const fixture = browserFixture()
    const titles = memoryGroupTitles()
    const before = new ConversationTabGroups(fixture.session, titles)
    await before.placementFor(activeRun('kept', { homeTabIds: [900] }))
    expect(await before.groupTabs('kept')).toEqual([900])
    expect(await before.groupTabs('never-ran')).toEqual([])

    // Sumo restarted, or the user reopened the closed group.
    const group = fixture.groups[0]
    if (!group) throw new Error('Expected the group')
    group.groupId = 'group-restored'
    group.tabIds = [101, 102]
    const after = new ConversationTabGroups(fixture.session, titles)
    expect(await after.groupTabs('kept')).toEqual([101, 102])
    expect(await before.groupTabs('kept')).toEqual([101, 102])

    fixture.groups.length = 0
    expect(await after.groupTabs('kept')).toEqual([])
  })

  it('a restored group belongs to the newest conversation of its title', async () => {
    const fixture = browserFixture()
    const titles = memoryGroupTitles()
    titles.set('older', 'sumo/research')
    const before = new ConversationTabGroups(fixture.session, titles)
    await before.placementFor(activeRun('newer', { homeTabIds: [900] }))

    const after = new ConversationTabGroups(fixture.session, titles)
    expect(await after.groupTabs('older')).toEqual([])
    expect(await after.groupTabs('newer')).toEqual([900])
  })

  it('a new conversation gets its own group', async () => {
    const fixture = browserFixture()
    const groups = new ConversationTabGroups(fixture.session)
    await groups.placementFor(activeRun('a', { homeTabIds: [900] }))
    const second = await groups.placementFor(
      activeRun('b', { homeTabIds: [101] }),
    )
    expect(second?.defaultTabGroupId).toBe('group-2')
    expect(fixture.groups.map((group) => group.tabIds)).toEqual([[900], [101]])
  })
})

function activeRun(
  conversationId: string,
  overrides: Partial<ActiveConversationRun> = {},
): ActiveConversationRun {
  return {
    conversationId,
    runId: 'run-1',
    panelsVisible: true,
    tabGroup: { title: 'sumo/research', colorKey: 'sumo' },
    homeTabIds: [],
    linkedTabIds: [],
    signal: new AbortController().signal,
    associateTabs: () => true,
    notePage: () => undefined,
    ...overrides,
  }
}

function browserFixture() {
  const pages = [page(1, 101), page(2, 102), page(3, 103)]
  const tabs = [
    ...pages.map((entry) => ({ tabId: entry.tabId, windowId: 7 })),
    { tabId: 900, windowId: 7 },
    { tabId: 501, windowId: 8 },
  ]
  const groups: Array<{
    groupId: string
    tabIds: number[]
    title: string
    color: string
    collapsed: boolean
    windowId: number
  }> = []
  const calls: Array<Record<string, unknown> & { method: string }> = []
  let nextGroup = 1
  const find = (groupId: unknown) => {
    const group = groups.find((candidate) => candidate.groupId === groupId)
    if (!group) throw new Error('No such group')
    return group
  }
  const session = {
    pages: {
      list: async () => pages,
      getInfo: (pageId: number) =>
        pages.find((candidate) => candidate.pageId === pageId),
    },
    cdp: async (method: string, params: Record<string, unknown> = {}) => {
      switch (method) {
        case 'Browser.getTabs':
          calls.push({ method: 'tabs' })
          return { tabs }
        case 'Browser.createTabGroup': {
          calls.push({ method: 'create', ...params })
          const group = {
            groupId: `group-${nextGroup++}`,
            tabIds: [...(params.tabIds as number[])],
            title: String(params.title ?? ''),
            color: 'grey',
            collapsed: false,
            windowId: 7,
          }
          groups.push(group)
          return { group }
        }
        case 'Browser.addTabsToGroup': {
          calls.push({ method: 'add', ...params })
          const group = find(params.groupId)
          group.tabIds.push(...(params.tabIds as number[]))
          return { group }
        }
        case 'Browser.removeTabsFromGroup': {
          calls.push({ method: 'remove', ...params })
          for (const group of groups) {
            group.tabIds = group.tabIds.filter(
              (tabId) => !(params.tabIds as number[]).includes(tabId),
            )
          }
          return {}
        }
        case 'Browser.updateTabGroup': {
          calls.push({ method: 'update', ...params })
          const group = find(params.groupId)
          if (typeof params.color === 'string') group.color = params.color
          return { group }
        }
        case 'Browser.getTabGroups':
          calls.push({ method: 'list' })
          return { groups }
        case 'Browser.moveTab': {
          calls.push({ method: 'move', ...params })
          const tab = tabs.find((entry) => entry.tabId === params.tabId)
          if (!tab) throw new Error('No such tab')
          tab.windowId = params.windowId as number
          return { tab }
        }
        default:
          throw new Error(`Unexpected CDP method: ${method}`)
      }
    },
  } as unknown as BrowserSession
  return { calls, groups, pages, session, tabs }
}

function page(pageId: number, tabId: number) {
  return {
    pageId,
    tabId,
    targetId: `target-${pageId}`,
    url: 'about:blank',
    title: '',
    isActive: false,
    isLoading: false,
    loadProgress: 1,
    isPinned: false,
    windowId: 7,
    groupId: undefined as string | undefined,
  }
}

async function eventually(assertion: () => void): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      assertion()
      return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  assertion()
}
