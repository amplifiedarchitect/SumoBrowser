import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { ServerWebSocket } from 'bun'
import { PageManager } from '../core/pages'
import { CdpBackend } from './cdp'
import { PageCrashedError } from './page-crash'

const TAB = {
  targetId: 'page',
  tabId: 7,
  url: 'https://shop.example',
  title: 'Shop',
  isActive: true,
}

/** A browser whose page never answers a script, and that says when it crashes. */
function fakeBrowser(crashedAtAttach = false) {
  const heard: string[] = []
  let socket: ServerWebSocket<unknown> | undefined
  let crashed = crashedAtAttach
  const event = (method: string) =>
    socket?.send(JSON.stringify({ method, params: {}, sessionId: 's1' }))
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request, self) {
      if (self.upgrade(request)) return undefined
      return Response.json({
        webSocketDebuggerUrl: `ws://127.0.0.1:${self.port}/devtools/browser`,
      })
    },
    websocket: {
      open(ws) {
        socket = ws
      },
      message(ws, data) {
        const { id, method, sessionId } = JSON.parse(String(data))
        heard.push(method)
        const answer = (result: unknown) => {
          ws.send(JSON.stringify({ id, result, sessionId }))
        }
        // A crashed page answers nothing.
        const silent = sessionId && crashed && method !== 'Page.navigate'
        if (silent || method === 'Runtime.evaluate') return
        if (method === 'Page.navigate') {
          if (crashed) event('Inspector.targetReloadedAfterCrash')
          crashed = false
          answer({ frameId: 'page', loaderId: 'l' })
        } else if (method === 'Target.attachToTarget') {
          answer({ sessionId: 's1' })
          if (crashed) event('Inspector.targetCrashed')
        } else if (method === 'Browser.getTabs') {
          answer({ tabs: [TAB] })
        } else {
          answer({})
        }
      },
    },
  })
  return {
    heard,
    port: server.port as number,
    crash() {
      crashed = true
      event('Inspector.targetCrashed')
    },
    stop: () => server.stop(true),
  }
}

describe('a crashed page', () => {
  let browser: ReturnType<typeof fakeBrowser>
  let cdp: CdpBackend

  async function start(crashedAtAttach = false) {
    browser = fakeBrowser(crashedAtAttach)
    cdp = new CdpBackend({ port: browser.port, exitOnReconnectFailure: false })
    await cdp.connect()
    const pages = new PageManager(cdp)
    await pages.list()
    return pages
  }

  beforeEach(() => {
    browser = undefined as never
  })
  afterEach(async () => {
    await cdp.disconnect()
    browser.stop()
  })

  it('ends the command waiting on it and refuses the next ones at once', async () => {
    const pages = await start()
    const { session } = await pages.getSession(1)
    const waiting = session.Runtime.evaluate({ expression: 'x' })
    await Bun.sleep(20)
    browser.crash()
    await expect(waiting).rejects.toBeInstanceOf(PageCrashedError)
    browser.heard.length = 0
    await expect(session.DOM.getDocument()).rejects.toThrow('the page crashed')
    expect(browser.heard).toEqual([])
    // The browser itself and the way back stay open.
    await pages.list()
    await session.Page.navigate({ url: 'https://shop.example/2' })
    await session.DOM.getDocument()
    expect(browser.heard).toContain('DOM.getDocument')
  }, 5000)

  it('can be attached to and loaded again', async () => {
    const pages = await start(true)
    const { session } = await pages.getSession(1)
    browser.heard.length = 0
    await session.Page.navigate({ url: 'https://shop.example/2' })
    await Bun.sleep(20)
    expect(browser.heard).toContain('Page.enable')
    expect(browser.heard).toContain('Runtime.enable')
  }, 5000)
})
