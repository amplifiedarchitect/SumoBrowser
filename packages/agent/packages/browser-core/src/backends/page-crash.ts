/**
 * The page's own process died (out of memory, a browser fault). Its tab stays,
 * with an error where the page was, and takes a new address or a reload.
 */
export class PageCrashedError extends Error {
  constructor() {
    super(
      'the page crashed, so its tab no longer answers. Load it again with `navigate` (action "reload", or another url)',
    )
    this.name = 'PageCrashedError'
  }
}

/** Commands a crashed page's tab still takes: they load it again. */
const LOADS_AGAIN = new Set(['Page.navigate', 'Page.reload'])

/**
 * The sessions whose page has crashed. Such a page answers nothing, so every
 * command to it waited out the whole request timeout (over a minute a step),
 * though Chromium says at once that it crashed. Commands to it are refused
 * right away until it is loaded again.
 */
export class CrashedSessions {
  private readonly ids = new Set<string>()

  /** Whether this command would wait for a page that is not there. */
  refuses(method: string, sessionId: string | undefined): boolean {
    return (
      sessionId !== undefined &&
      this.ids.has(sessionId) &&
      !LOADS_AGAIN.has(method)
    )
  }

  /** Notes what one event says; true when the session's page just crashed. */
  note(event: string, sessionId: string): boolean {
    if (event === 'Inspector.targetCrashed') {
      this.ids.add(sessionId)
      return true
    }
    if (event === 'Inspector.targetReloadedAfterCrash') {
      this.ids.delete(sessionId)
    }
    return false
  }

  clear(): void {
    this.ids.clear()
  }
}
