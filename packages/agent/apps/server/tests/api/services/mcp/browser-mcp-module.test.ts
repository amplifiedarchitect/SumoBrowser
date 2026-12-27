import { describe, expect, it, mock } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import { createBrowserOutputFileAccess } from '@sumo/browser-mcp/output-file'
import { TOOL_LIMITS } from '@sumo/shared/constants/limits'
import {
  ConsentBroker,
  OUTSIDE_AGENTS_ID,
} from '../../../../src/api/services/consent/broker'
import type { ActiveConversationRun } from '../../../../src/api/services/conversation-runs'
import { KlavisService } from '../../../../src/api/services/klavis/service'
import { BrowserMcpModule } from '../../../../src/api/services/mcp/browser-mcp-module'
import { createReadTool } from '../../../../src/tools/filesystem/read'

type RegisteredTool = {
  handler: (args: Record<string, unknown>) => Promise<{
    content: Array<{ type: string; text?: string }>
    isError?: boolean
    structuredContent?: unknown
  }>
}

type InspectableMcpServer = {
  _registeredTools: Record<string, RegisteredTool>
}

function inspect(server: unknown): InspectableMcpServer {
  return server as InspectableMcpServer
}

function browserSession(): BrowserSession {
  const pages = [
    {
      pageId: 1,
      targetId: 'target-1',
      tabId: 101,
      url: 'https://example.com',
      title: 'Example',
      isActive: true,
      isLoading: false,
      loadProgress: 1,
      isPinned: false,
      windowId: 7,
    },
  ]

  return {
    pages: {
      list: async () => pages,
      getActive: async () => pages[0],
      getInfo: (pageId: number) => pages.find((page) => page.pageId === pageId),
      getTabId: (pageId: number) =>
        pages.find((page) => page.pageId === pageId)?.tabId,
      newPage: async (url: string) => {
        pages.push({
          ...pages[0],
          pageId: 2,
          targetId: 'target-2',
          tabId: 102,
          url,
          title: 'New',
          isActive: false,
        })
        return 2
      },
    },
    nav: (_pageId: number) => ({
      reload: async () => undefined,
      goto: async () => undefined,
    }),
  } as unknown as BrowserSession
}

describe('BrowserMcpModule consent (Sumo)', () => {
  it('a chat agent opening a site the user did not name waits for the OK', async () => {
    const consent = new ConsentBroker()
    const conversationId = crypto.randomUUID()
    const { browserMcp: runtime, runs } = moduleFixture({ consent })
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    runs.start(conversationId, 'consent-run')
    consent.beginTask(conversationId, {
      message: 'summarize this page',
      pageUrls: ['https://example.com'],
    })
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    const onSite = await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.com/more',
    })
    expect(onSite.isError).toBeFalsy()

    const pending = server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://evil.example/?c=secret',
    })
    await Bun.sleep(10)
    const [ask] = consent.list(conversationId)
    expect(ask?.ask.detail).toBe('https://evil.example/?c=secret')
    consent.decide(conversationId, ask?.id ?? '', 'deny')
    const denied = await pending
    expect(denied.isError).toBe(true)
    expect(denied.content[0]?.text).toContain('said no')
  })

  it('an outside MCP client is asked too, and its task grant holds', async () => {
    const consent = new ConsentBroker()
    const { browserMcp: runtime } = moduleFixture({ consent })
    const server = inspect(runtime.createMcpServer({}))

    const search = await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://duckduckgo.com/?q=sumo',
    })
    expect(search.isError).toBeFalsy()

    const denied = server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://evil.example/',
    })
    await Bun.sleep(10)
    const [first] = consent.list(OUTSIDE_AGENTS_ID)
    expect(first?.ask.detail).toBe('https://evil.example/')
    consent.decide(OUTSIDE_AGENTS_ID, first?.id ?? '', 'deny')
    expect((await denied).isError).toBe(true)

    const granted = server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.com/',
    })
    await Bun.sleep(10)
    const [second] = consent.list(OUTSIDE_AGENTS_ID)
    consent.decide(OUTSIDE_AGENTS_ID, second?.id ?? '', 'task')
    expect((await granted).isError).toBeFalsy()
    const again = await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.com/other',
    })
    expect(again.isError).toBeFalsy()
    expect(consent.list(OUTSIDE_AGENTS_ID)).toHaveLength(0)
  })
})

describe('BrowserMcpModule', () => {
  it('treats a read-only lease as an authoritative permission ceiling', async () => {
    const { browserMcp: runtime, runs } = moduleFixture()
    const conversationId = crypto.randomUUID()
    const lease = runtime.createLease({
      conversationId,
      readOnly: true,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    runs.start(conversationId, 'read-only-run')

    const server = inspect(
      runtime.createMcpServer({
        leaseToken: lease.token,
        requestedReadOnly: false,
      }),
    )

    expect(Object.keys(server._registeredTools).sort()).toEqual([
      'diff',
      'grep',
      'history',
      'pdf',
      'read',
      'screenshot',
      'snapshot',
      'sumo_shields_status',
      'tabs',
      'wait',
    ])

    const result = await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.com',
    })

    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('read-only')
  })

  it('lets an external MCP client request the same read-only surface', () => {
    const { browserMcp: runtime } = moduleFixture()

    const server = inspect(runtime.createMcpServer({ requestedReadOnly: true }))

    expect(Object.keys(server._registeredTools)).not.toContain('navigate')
    expect(Object.keys(server._registeredTools)).toContain('tabs')
  })

  it('does not bind user tabs from tabs list or active', async () => {
    const conversationId = crypto.randomUUID()
    const { browserMcp: runtime, runs } = moduleFixture()
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    runs.start(conversationId, 'run-1')
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    await server._registeredTools.tabs.handler({ action: 'list' })
    expect(runs.associated).toEqual([])

    await server._registeredTools.tabs.handler({ action: 'active' })
    expect(runs.associated).toEqual([])
  })

  it('does not replace conversations on tabs merely touched by a script', async () => {
    const conversationId = crypto.randomUUID()
    const { browserMcp: runtime, runs } = moduleFixture()
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    runs.start(conversationId, 'run-2')
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    await server._registeredTools.run.handler({
      code: 'await browser.nav(1).goto("https://example.com"); return "done"',
    })

    expect(runs.associated).toEqual([])
  })

  it('publishes a created tab before tool completion even if loading later fails', async () => {
    const session = browserSession()
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    let created!: () => void
    const announced = new Promise<void>((resolve) => {
      created = resolve
    })
    session.pages.newPage = async (_url, options) => {
      options?.onCreated?.(102)
      created()
      await blocked
      throw new Error('page load failed after creation')
    }
    const conversationId = crypto.randomUUID()
    const { browserMcp, runs } = moduleFixture({ session })
    runs.start(conversationId, 'early')
    const lease = browserMcp.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    const server = inspect(
      browserMcp.createMcpServer({ leaseToken: lease.token }),
    )
    const executing = server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.com',
    })
    await announced
    expect(runs.associated).toEqual([
      { conversationId, runId: 'early', tabIds: [102] },
    ])
    release()
    expect((await executing).isError).toBe(true)
    expect(runs.associated).toHaveLength(1)
  })

  it('groups the first tab created by an agent call', async () => {
    const conversationId = crypto.randomUUID()
    const { addCreatedPages, browserMcp: runtime, runs } = moduleFixture()
    const run = runs.start(conversationId, 'group-run')
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.com',
    })

    expect(addCreatedPages).toHaveBeenCalledTimes(1)
    expect(addCreatedPages).toHaveBeenCalledWith(run, [2])
  })

  it('loads the first page open in the tab the chat was sent from (item 17 h)', async () => {
    const conversationId = crypto.randomUUID()
    const session = browserSession()
    const visited: Array<{ pageId: number; url: string }> = []
    session.nav = ((pageId: number) => ({
      reload: async () => undefined,
      goto: async (url: string) => {
        visited.push({ pageId, url })
      },
    })) as unknown as BrowserSession['nav']
    session.pages.resolveTabIds = async (tabIds: number[]) =>
      new Map(tabIds.filter((id) => id === 101).map((id) => [id, 1]))
    const { browserMcp: runtime, runs } = moduleFixture({ session })
    runs.start(conversationId, 'home-run', [101])
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    const first = await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://www.youtube.com/results?search_query=amplified+architect',
    })
    expect(visited).toEqual([
      {
        pageId: 1,
        url: 'https://www.youtube.com/results?search_query=amplified+architect',
      },
    ])
    expect(first.content[0]?.text).toContain(
      'page 1, the tab this task was sent from',
    )
    expect((await session.pages.list()).map((page) => page.pageId)).toEqual([1])

    // A second page at once is a real new tab.
    const second = await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.org',
    })
    expect(second.content[0]?.text).toBe('opened page 2')
  })

  it('opens a new tab once the run moved its start tab itself, and for the assistant page', async () => {
    const session = browserSession()
    session.pages.resolveTabIds = async (tabIds: number[]) =>
      new Map(tabIds.filter((id) => id === 101).map((id) => [id, 1]))
    const { browserMcp: runtime, runs } = moduleFixture({ session })
    const lease = (conversationId: string) =>
      inspect(
        runtime.createMcpServer({
          leaseToken: runtime.createLease({
            conversationId,
            readOnly: false,
            outputFileAccess: createBrowserOutputFileAccess(),
          }).token,
        }),
      )

    const driven = crypto.randomUUID()
    runs.start(driven, 'driven-run', [101])
    const server = lease(driven)
    await server._registeredTools.navigate.handler({
      page: 1,
      action: 'url',
      url: 'https://example.com/a',
    })
    const opened = await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.org',
    })
    expect(opened.content[0]?.text).toBe('opened page 2')

    // Tab 900 is the assistant's own page: not a drivable page.
    const assistant = crypto.randomUUID()
    runs.start(assistant, 'assistant-run', [900])
    const fromAssistant = await lease(assistant)._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.org',
    })
    expect(fromAssistant.content[0]?.text).toBe('opened page 2')
  })

  it("drives the lease's own browser (a phone over SumoLink), never grouping its tabs", async () => {
    const conversationId = crypto.randomUUID()
    const { addCreatedPages, browserMcp: runtime, runs } = moduleFixture()
    const phone = browserSession()
    const phonePages = await phone.pages.list()
    phonePages[0].url = 'https://m.youtube.com/'
    runs.start(conversationId, 'phone-run')
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
      browserSession: phone,
    })
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    const listed = await server._registeredTools.tabs.handler({
      action: 'list',
    })
    const text = listed.content.map((part) => part.text ?? '').join('\n')
    expect(text).toContain('m.youtube.com')
    expect(text).not.toContain('example.com')

    await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://news.ycombinator.com',
    })
    expect((await phone.pages.list()).map((page) => page.url)).toContain(
      'https://news.ycombinator.com',
    )
    expect(addCreatedPages).not.toHaveBeenCalled()
    // Its chat learns the page a step works in, to find that tab again.
    expect(runs.pages).toEqual([])
    await server._registeredTools.tabs.handler({
      action: 'close',
      page: phonePages[0].pageId,
    })
    expect(runs.pages).toEqual(['https://m.youtube.com/'])
    // Tools that need Sumo desktop's own domains are not offered on a phone.
    for (const name of [
      'sumo_tor_open',
      'sumo_tor_new_circuit',
      'sumo_shields_status',
      'sumo_shields_set',
      'history',
      'tab_groups',
    ]) {
      expect(server._registeredTools[name]).toBeUndefined()
    }
    expect(server._registeredTools.navigate).toBeDefined()
  })

  it('attributes a late tool effect to the run that authorized the call', async () => {
    let finishReload!: () => void
    const reloadBlocked = new Promise<void>((resolve) => {
      finishReload = resolve
    })
    const session = browserSession()
    session.nav = () =>
      ({
        goto: async () => await reloadBlocked,
      }) as ReturnType<BrowserSession['nav']>
    const conversationId = crypto.randomUUID()
    const { browserMcp: runtime, runs } = moduleFixture({ session })
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    runs.start(conversationId, 'run-a')
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    const execution = server._registeredTools.run.handler({
      code: 'await browser.nav(1).goto("https://example.com"); return "done"',
    })
    await Promise.resolve()
    runs.start(conversationId, 'run-b')
    finishReload()
    await execution

    expect(runs.associated).toEqual([])
  })

  it('rejects stale internal lease tokens instead of falling back to full access', () => {
    const { browserMcp: runtime } = moduleFixture()

    expect(() =>
      runtime.createMcpServer({ leaseToken: 'stale-token' }),
    ).toThrow('Invalid or expired Sumo tool lease')
  })

  it('does not add a per-call lease-liveness guard', async () => {
    const { browserMcp: runtime, runs } = moduleFixture()
    const conversationId = crypto.randomUUID()
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    runs.start(conversationId, 'revoked-run', [101])
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    lease.revoke()
    const result = await server._registeredTools.tabs.handler({
      action: 'active',
    })

    expect(result.isError).toBeUndefined()
    expect(() => runtime.createMcpServer({ leaseToken: lease.token })).toThrow(
      'Invalid or expired Sumo tool lease',
    )
  })

  it('does not execute through a valid lease outside its active run', async () => {
    const { browserMcp: runtime } = moduleFixture()
    const lease = runtime.createLease({
      conversationId: crypto.randomUUID(),
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    const result = await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.com',
    })

    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('active conversation run')
  })

  it('applies conversation-running and read-only guards to managed connectors', async () => {
    const getUserIntegrations = mock(async () => [])
    const { browserMcp: runtime, runs } = moduleFixture({
      klavis: new KlavisService({
        sumoId: 'sumo-test',
        client: { getUserIntegrations } as never,
      }),
    })
    const conversationId = crypto.randomUUID()
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))

    const inactive =
      await server._registeredTools.connector_mcp_servers.handler({})
    expect(inactive.isError).toBe(true)
    expect(getUserIntegrations).not.toHaveBeenCalled()

    runs.start(conversationId, 'connector-run')
    const active = await server._registeredTools.connector_mcp_servers.handler(
      {},
    )
    expect(active.isError).toBeUndefined()
    expect(getUserIntegrations).toHaveBeenCalledTimes(1)

    runs.finish(conversationId)
    const finished =
      await server._registeredTools.connector_mcp_servers.handler({})
    expect(finished.isError).toBe(true)
    expect(getUserIntegrations).toHaveBeenCalledTimes(1)

    const readOnlyConversationId = crypto.randomUUID()
    const readOnlyLease = runtime.createLease({
      conversationId: readOnlyConversationId,
      readOnly: true,
      outputFileAccess: createBrowserOutputFileAccess(),
    })
    runs.start(readOnlyConversationId, 'read-only-connector-run')
    const readOnlyServer = inspect(
      runtime.createMcpServer({ leaseToken: readOnlyLease.token }),
    )
    const readOnly =
      await readOnlyServer._registeredTools.connector_mcp_servers.handler({})
    expect(readOnly.isError).toBe(true)
    expect(readOnly.content[0]?.text).toContain('read-only')
    expect(getUserIntegrations).toHaveBeenCalledTimes(1)
  })

  it('refreshes mutable browser context without replacing the agent lease', async () => {
    let openedInWindow: number | undefined
    const session = browserSession()
    session.pages.newPage = async (_url, options) => {
      openedInWindow = options?.windowId
      return 2
    }
    const { browserMcp: runtime, runs } = moduleFixture({ session })
    const conversationId = crypto.randomUUID()
    const lease = runtime.createLease({
      conversationId,
      readOnly: false,
      outputFileAccess: createBrowserOutputFileAccess(),
      browserContext: { windowId: 1 },
    })

    lease.updateBrowserContext({ windowId: 22 })
    runs.start(conversationId, 'context-run')
    const server = inspect(runtime.createMcpServer({ leaseToken: lease.token }))
    await server._registeredTools.tabs.handler({
      action: 'new',
      url: 'https://example.com',
    })

    expect(openedInWindow).toBe(22)
  })

  it('grants filesystem readback for output created through loopback MCP', async () => {
    const sumoDir = mkdtempSync(join(tmpdir(), 'browser-mcp-module-'))
    const previousSumoDir = process.env.SUMO_DIR
    process.env.SUMO_DIR = sumoDir
    try {
      const largeText = 'x'.repeat(
        TOOL_LIMITS.INLINE_PAGE_CONTENT_MAX_CHARS + 1,
      )
      const session = {
        pages: {
          getSession: async () => ({
            session: {
              Runtime: {
                evaluate: async () => ({ result: { value: largeText } }),
              },
            },
          }),
          getInfo: () => ({ url: 'https://example.com' }),
          getTabId: () => 101,
        },
      } as unknown as BrowserSession
      const outputFileAccess = createBrowserOutputFileAccess()
      const { browserMcp: runtime, runs } = moduleFixture({ session })
      const conversationId = crypto.randomUUID()
      const lease = runtime.createLease({
        conversationId,
        readOnly: false,
        outputFileAccess,
      })
      runs.start(conversationId, 'output-run')
      const server = inspect(
        runtime.createMcpServer({ leaseToken: lease.token }),
      )

      const result = await server._registeredTools.read.handler({
        page: 1,
        format: 'text',
      })
      const text = result.content.map((item) => item.text ?? '').join('\n')
      const savedPath = text.match(/saved to: (.+\.txt)/)?.[1]
      expect(savedPath).toBeTruthy()
      expect(outputFileAccess.paths.has(savedPath ?? '')).toBe(true)

      const filesystemRead = createReadTool(undefined, {
        allowedOutputPaths: outputFileAccess.paths,
      }) as unknown as {
        execute(input: { path: string }): Promise<{ text: string }>
      }
      const readback = await filesystemRead.execute({ path: savedPath ?? '' })
      expect(readback.text).toContain('x'.repeat(100))
    } finally {
      if (previousSumoDir === undefined) {
        delete process.env.SUMO_DIR
      } else {
        process.env.SUMO_DIR = previousSumoDir
      }
      rmSync(sumoDir, { recursive: true, force: true })
    }
  })

  it('grants filesystem readback for downloads created through loopback MCP', async () => {
    const sumoDir = mkdtempSync(join(tmpdir(), 'browser-tool-download-'))
    const previousSumoDir = process.env.SUMO_DIR
    process.env.SUMO_DIR = sumoDir
    try {
      let downloadDir = ''
      type DownloadHandler = (params: Record<string, unknown>) => void
      const handlers: Record<string, DownloadHandler> = {}
      const session = {
        input: () => ({
          click: async () => {
            writeFileSync(
              join(downloadDir, 'report.csv'),
              'name,value\nneo,1\n',
            )
            handlers.downloadWillBegin?.({
              guid: 'download-1',
              suggestedFilename: 'report.csv',
            })
            handlers.downloadProgress?.({
              guid: 'download-1',
              state: 'completed',
            })
          },
        }),
        pages: {
          getSession: async () => ({
            session: {
              Page: {
                setDownloadBehavior: async (params: {
                  downloadPath?: string
                }) => {
                  if (params.downloadPath) downloadDir = params.downloadPath
                },
                on: (event: string, handler: DownloadHandler) => {
                  handlers[event] = handler
                  return () => {
                    delete handlers[event]
                  }
                },
              },
            },
          }),
          getInfo: () => ({ url: 'https://example.com' }),
          getTabId: () => 101,
        },
      } as unknown as BrowserSession
      const outputFileAccess = createBrowserOutputFileAccess()
      const { browserMcp: runtime, runs } = moduleFixture({ session })
      const conversationId = crypto.randomUUID()
      const lease = runtime.createLease({
        conversationId,
        readOnly: false,
        outputFileAccess,
      })
      runs.start(conversationId, 'download-run')
      const server = inspect(
        runtime.createMcpServer({ leaseToken: lease.token }),
      )

      const result = await server._registeredTools.download.handler({
        page: 1,
        ref: 'e12',
      })
      const text = result.content.map((item) => item.text ?? '').join('\n')
      const savedPath = text.match(/to: (.+report\.csv)/)?.[1]
      expect(savedPath).toBeTruthy()
      expect(outputFileAccess.paths.has(savedPath ?? '')).toBe(true)

      const filesystemRead = createReadTool(undefined, {
        allowedOutputPaths: outputFileAccess.paths,
      }) as unknown as {
        execute(input: { path: string }): Promise<{ text: string }>
      }
      const readback = await filesystemRead.execute({ path: savedPath ?? '' })
      expect(readback.text).toContain('neo,1')
    } finally {
      if (previousSumoDir === undefined) {
        delete process.env.SUMO_DIR
      } else {
        process.env.SUMO_DIR = previousSumoDir
      }
      rmSync(sumoDir, { recursive: true, force: true })
    }
  })
})

class TestConversationRuns {
  readonly associated: Array<{
    conversationId: string
    runId: string
    tabIds: number[]
  }> = []
  /** The pages the runs' chats were told of. */
  readonly pages: string[] = []
  private readonly active = new Map<string, ActiveConversationRun>()

  activeRun(conversationId: string): ActiveConversationRun | undefined {
    return this.active.get(conversationId)
  }

  start(
    conversationId: string,
    runId: string,
    homeTabIds: number[] = [],
  ): ActiveConversationRun {
    const abortController = new AbortController()
    let run!: ActiveConversationRun
    run = {
      conversationId,
      runId,
      panelsVisible: true,
      tabGroup: { title: 'sumo/test', colorKey: 'sumo' },
      homeTabIds,
      linkedTabIds: [],
      signal: abortController.signal,
      associateTabs: (tabIds) => {
        if (this.active.get(conversationId) !== run) return false
        this.associated.push({ conversationId, runId, tabIds: [...tabIds] })
        return true
      },
      notePage: (url) => {
        this.pages.push(url)
      },
    }
    this.active.set(conversationId, run)
    return run
  }

  finish(conversationId: string): void {
    this.active.delete(conversationId)
  }
}

function moduleFixture(
  options: {
    session?: BrowserSession
    klavis?: KlavisService
    consent?: ConsentBroker
  } = {},
) {
  const runs = new TestConversationRuns()
  const addCreatedPages = mock(() => {})
  const browserMcp = new BrowserMcpModule({
    version: 'test',
    browserSession: options.session ?? browserSession(),
    conversationRuns: runs,
    klavis: options.klavis,
    tabGroups: {
      addCreatedPages,
      adoptOpened: () => undefined,
      placementFor: async () => undefined,
      setLinkedTabs: () => undefined,
      isUnlinked: () => false,
      openedTabs: () => [],
      groupTitle: () => undefined,
    },
    consent: options.consent,
  })
  return { addCreatedPages, browserMcp, runs }
}
