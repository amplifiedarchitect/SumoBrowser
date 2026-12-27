import { describe, expect, it } from 'bun:test'
import type { PageInfo } from '@sumo/browser-core/core/pages'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import type { ToolContext } from '@sumo/browser-mcp/tools/framework'
import { tabs } from '@sumo/browser-mcp/tools/tabs'
import { windows } from '@sumo/browser-mcp/tools/windows'
import type { ActiveConversationRun } from '../../../../src/api/services/conversation-runs'
import { dispatchBrowserTool } from '../../../../src/api/services/mcp/browser-tool-dispatch'
import { RunHomePages } from '../../../../src/api/services/mcp/run-home-page'

/** A browser with tabs 1 to 3; the user looks at `front`. */
function browser(front: number) {
  const state = { front, open: [1, 2, 3], activated: [] as number[] }
  const opened: { background?: boolean }[] = []
  const list = async () =>
    state.open.map(
      (tabId) =>
        ({
          pageId: tabId * 10,
          tabId,
          url: `https://${tabId}.example/`,
          title: '',
          isActive: tabId === state.front,
        }) as PageInfo,
    )
  const session = {
    pages: {
      list,
      getActive: async () =>
        (await list()).find((page) => page.isActive) ?? null,
      newPage: async (
        _url: string,
        options: { background?: boolean; onCreated?: (id: number) => void },
      ) => {
        opened.push({ background: options.background })
        const tabId = state.open.length + 1
        state.open.push(tabId)
        if (!options.background) state.front = tabId
        options.onCreated?.(tabId)
        return tabId * 10
      },
      getInfo: () => undefined,
    },
    windows: {
      activate: async (windowId: number) => {
        state.activated.push(windowId)
      },
    },
  } as unknown as BrowserSession
  return { state, opened, session }
}

function run(homeTabIds: number[]): ActiveConversationRun {
  return {
    conversationId: 'chat',
    runId: 'run',
    panelsVisible: true,
    tabGroup: undefined,
    homeTabIds,
    linkedTabIds: [],
    signal: new AbortController().signal,
    associateTabs: () => true,
    notePage: () => undefined,
  }
}

function call(
  session: BrowserSession,
  homePages: RunHomePages,
  active: ActiveConversationRun,
) {
  return (tool: typeof tabs | typeof windows, args: Record<string, unknown>) =>
    dispatchBrowserTool({
      tool,
      args,
      context: { session } as ToolContext,
      run: active,
      readOnly: false,
      source: 'chat',
      tabGroups: { addCreatedPages: () => {}, adoptOpened: () => undefined },
      homePages,
    } as unknown as Parameters<typeof dispatchBrowserTool>[0])
}

describe('a run works in its own tab', () => {
  it('names its own tab as the active one, wherever the user is', async () => {
    const { session, state } = browser(1)
    const homePages = new RunHomePages()
    const active = run([1])
    const use = call(session, homePages, active)
    state.front = 3
    expect(await use(tabs, { action: 'active' })).toMatchObject({
      structuredContent: { page: { tabId: 1 } },
    })
    homePages.noteDriven(active, 2)
    expect((await homePages.current(active, session.pages))?.tabId).toBe(2)
    // Its last tab was closed: back to the one before, then to none.
    state.open = [1, 3]
    expect((await homePages.current(active, session.pages))?.tabId).toBe(1)
    state.open = [3]
    expect(await homePages.current(active, session.pages)).toBeNull()
  })

  it('opens a tab in front only for a user who is watching', async () => {
    const { session, state, opened } = browser(1)
    const use = call(session, new RunHomePages(), run([1]))
    await use(tabs, { action: 'new', background: false })
    expect(opened).toEqual([{ background: false }])
    expect(state.front).toBe(4)
    // The user goes to another tab.
    state.front = 3
    await use(tabs, { action: 'new', background: false })
    expect(opened[1]).toEqual({ background: true })
    expect(state.front).toBe(3)
  })

  it('raises a window only for a user who is watching', async () => {
    const { session, state } = browser(1)
    const use = call(session, new RunHomePages(), run([1]))
    await use(windows, { action: 'activate', windowId: 5 })
    state.front = 2
    await use(windows, { action: 'activate', windowId: 6 })
    expect(state.activated).toEqual([5])
  })
})
