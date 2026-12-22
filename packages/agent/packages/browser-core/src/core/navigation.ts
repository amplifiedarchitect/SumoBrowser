import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import type { PageManager } from './pages'
import { waitForArrival } from './settle'

/**
 * Why the page shows the browser's own error page ("This site can't be
 * reached"), or undefined when it loaded. Read at once, so a dead link is
 * known on the step that opened it, not one turn later from a snapshot.
 */
export async function loadFailure(
  session: ProtocolApi,
): Promise<string | undefined> {
  try {
    const result = await session.Runtime.evaluate({
      expression: `(() => {
        if (!document.URL.startsWith('chrome-error://')) return ''
        const head = document.querySelector('h1')?.innerText?.trim() || 'The page did not load'
        const code = document.querySelector('.error-code')?.innerText?.trim()
        return code ? head + ' (' + code + ')' : head
      })()`,
      returnByValue: true,
    })
    const text = String(result.result?.value ?? '').trim()
    return text || undefined
  } catch {
    return undefined
  }
}

/**
 * Navigation for a single page: url / reload / back / forward, each awaiting
 * arrival: DOMContentLoaded, then the DOM holding still (settle.ts), never
 * every image.
 */
export class Navigation {
  constructor(
    private readonly pages: PageManager,
    private readonly pageId: number,
  ) {}

  async goto(url: string): Promise<void> {
    const { session, targetId } = await this.pages.getSession(this.pageId)
    const mark = this.pages.signals.mark(this.pageId)
    const result = await session.Page.navigate({ url })
    // A dead address: the browser's error page loads at once, nothing to wait for.
    if (!result?.errorText) await this.arrive(session, targetId, mark, false)
  }

  /** Why the page did not load (its error page), or undefined when it loaded. */
  async failure(): Promise<string | undefined> {
    const { session } = await this.pages.getSession(this.pageId)
    return loadFailure(session)
  }

  async reload(): Promise<void> {
    const { session, targetId } = await this.pages.getSession(this.pageId)
    const mark = this.pages.signals.mark(this.pageId)
    await session.Page.reload()
    await this.arrive(session, targetId, mark, true)
  }

  async back(): Promise<void> {
    await this.history('back')
  }

  async forward(): Promise<void> {
    await this.history('forward')
  }

  private async history(direction: 'back' | 'forward'): Promise<void> {
    const { session, targetId } = await this.pages.getSession(this.pageId)
    const mark = this.pages.signals.mark(this.pageId)
    await session.Runtime.evaluate({
      expression: `history.${direction}()`,
      awaitPromise: true,
    })
    await this.arrive(session, targetId, mark, true)
  }

  private async arrive(
    session: Awaited<ReturnType<PageManager['getSession']>>['session'],
    targetId: string,
    mark: ReturnType<PageManager['signals']['mark']>,
    expectNavigation: boolean,
  ): Promise<void> {
    // A tab's main frame id is its target id.
    await waitForArrival(session, targetId, {
      signals: this.pages.signals,
      pageId: this.pageId,
      mark,
      expectNavigation,
    })
  }
}
