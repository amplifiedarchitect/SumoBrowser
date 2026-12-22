import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'

/** A JavaScript dialog (alert, confirm, prompt, beforeunload) waiting on a page. */
export interface PendingDialog {
  type: string
  message: string
  url: string
  defaultPrompt?: string
}

/** Counters at a moment, to ask later what happened on the page since then. */
export interface SignalMark {
  navigations: number
  domContentLoaded: number
  /** Main-frame documents committed so far (absent in marks made by hand). */
  committed?: number
  /** Times the main frame stopped loading so far (absent in marks made by hand). */
  stopped?: number
}

interface PageState {
  navigations: number
  committed: number
  stopped: number
  domContentLoaded: number
  dialog: PendingDialog | null
  unsubscribe: () => void
  waiters: Set<() => void>
}

/**
 * What CDP pushes about each attached page: main-frame navigations starting,
 * DOMContentLoaded, and JavaScript dialogs. A dialog freezes the page's main
 * thread, so any command sent to it waits until the dialog closes; tools read
 * this instead of waiting (an alert after a click would hang the step for
 * the whole tool timeout).
 */
export class PageSignals {
  private readonly states = new Map<number, PageState>()

  /** Starts listening on a freshly attached page session (replaces an older one). */
  watch(pageId: number, session: ProtocolApi, mainFrameId: string): void {
    this.forget(pageId)
    const state: PageState = {
      navigations: 0,
      committed: 0,
      stopped: 0,
      domContentLoaded: 0,
      dialog: null,
      unsubscribe: () => {},
      waiters: new Set(),
    }
    const wake = () => {
      for (const waiter of [...state.waiters]) waiter()
    }
    const navigationStarted = (frameId: string | undefined) => {
      if (frameId && frameId !== mainFrameId) return
      state.navigations++
      wake()
    }
    const offs: Array<() => void> = []
    const listen = (subscribe: () => () => void) => {
      try {
        offs.push(subscribe())
      } catch {
        // An event this browser does not have (an older phone build): skip it.
      }
    }
    listen(() =>
      session.Page.on('frameStartedNavigating', (params) =>
        navigationStarted(params.frameId),
      ),
    )
    listen(() =>
      session.Page.on('frameStartedLoading', (params) =>
        navigationStarted(params.frameId),
      ),
    )
    listen(() =>
      session.Page.on('frameNavigated', (params) => {
        if (params.frame.parentId || params.frame.id !== mainFrameId) return
        state.committed++
        wake()
      }),
    )
    listen(() =>
      session.Page.on('frameStoppedLoading', (params) => {
        if (params.frameId !== mainFrameId) return
        state.stopped++
        wake()
      }),
    )
    listen(() =>
      session.Page.on('domContentEventFired', () => {
        state.domContentLoaded++
        wake()
      }),
    )
    listen(() =>
      session.Page.on('javascriptDialogOpening', (params) => {
        state.dialog = {
          type: params.type,
          message: params.message,
          url: params.url,
          ...(params.defaultPrompt !== undefined &&
            params.type === 'prompt' && {
              defaultPrompt: params.defaultPrompt,
            }),
        }
        wake()
      }),
    )
    listen(() =>
      session.Page.on('javascriptDialogClosed', () => {
        state.dialog = null
        wake()
      }),
    )
    state.unsubscribe = () => {
      for (const off of offs) off()
    }
    this.states.set(pageId, state)
  }

  forget(pageId: number): void {
    const state = this.states.get(pageId)
    if (!state) return
    state.unsubscribe()
    for (const waiter of [...state.waiters]) waiter()
    this.states.delete(pageId)
  }

  mark(pageId: number): SignalMark {
    const state = this.states.get(pageId)
    return {
      navigations: state?.navigations ?? 0,
      domContentLoaded: state?.domContentLoaded ?? 0,
      committed: state?.committed ?? 0,
      stopped: state?.stopped ?? 0,
    }
  }

  /** Whether a main-frame navigation started after the mark. */
  navigatedSince(pageId: number, mark: SignalMark): boolean {
    return (this.states.get(pageId)?.navigations ?? 0) > mark.navigations
  }

  /** Whether a new main-frame document replaced the old one after the mark. */
  committedSince(pageId: number, mark: SignalMark): boolean {
    return (this.states.get(pageId)?.committed ?? 0) > (mark.committed ?? 0)
  }

  /**
   * Whether the main frame stopped loading after the mark: the end of a load,
   * and also of a navigation that never gets a document (a download, a 204).
   */
  stoppedSince(pageId: number, mark: SignalMark): boolean {
    return (this.states.get(pageId)?.stopped ?? 0) > (mark.stopped ?? 0)
  }

  /** Whether the page reached DOMContentLoaded after the mark. */
  loadedSince(pageId: number, mark: SignalMark): boolean {
    return (
      (this.states.get(pageId)?.domContentLoaded ?? 0) > mark.domContentLoaded
    )
  }

  dialog(pageId: number): PendingDialog | null {
    return this.states.get(pageId)?.dialog ?? null
  }

  /** The dialog closed by this agent's own answer, before the closed event arrives. */
  clearDialog(pageId: number): void {
    const state = this.states.get(pageId)
    if (state) state.dialog = null
  }

  /**
   * Resolves when `test` holds, the page is forgotten, or `ms` passes; true
   * only if `test` held. Event-driven: no polling.
   */
  waitFor(pageId: number, test: () => boolean, ms: number): Promise<boolean> {
    const state = this.states.get(pageId)
    if (test()) return Promise.resolve(true)
    if (!state || ms <= 0) return Promise.resolve(false)
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(timer)
        state.waiters.delete(check)
        resolve(ok)
      }
      const check = () => {
        if (test()) done(true)
        else if (!this.states.has(pageId)) done(false)
      }
      const timer = setTimeout(() => done(false), ms)
      state.waiters.add(check)
    })
  }

  /**
   * Resolves with the dialog once one is open on the page. Never resolves on
   * its own otherwise; `cancel` releases it.
   */
  nextDialog(pageId: number): {
    promise: Promise<PendingDialog>
    cancel: () => void
  } {
    let cancel = () => {}
    const promise = new Promise<PendingDialog>((resolve) => {
      const open = this.dialog(pageId)
      if (open) {
        resolve(open)
        return
      }
      const state = this.states.get(pageId)
      if (!state) return
      const check = () => {
        const dialog = state.dialog
        if (dialog) {
          state.waiters.delete(check)
          resolve(dialog)
        }
      }
      state.waiters.add(check)
      cancel = () => state.waiters.delete(check)
    })
    return { promise, cancel }
  }
}

/** The line a tool prints when a dialog holds the page. */
export function describeDialog(pageId: number, dialog: PendingDialog): string {
  const kind = dialog.type === 'beforeunload' ? 'leave-page' : dialog.type
  const text = dialog.message.trim() || '(no message)'
  const prompt =
    dialog.type === 'prompt'
      ? ' Give the answer as text with dialog_accept.'
      : ''
  return `A ${kind} dialog is open on page ${pageId}: "${text}". The page waits on it: use act with kind dialog_accept or dialog_dismiss.${prompt}`
}
