/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: an agent update goes in as soon as it is safe.
 * Chrome keeps a downloaded update until the extension is idle, and the
 * agent's background never idles (it holds its server subscription), so a
 * found update waited forever, across restarts too (the update test saw it).
 * A listener on onUpdateAvailable hands the timing to the extension: it
 * reloads, which installs the update, once no thread is running and no side
 * panel or popup is open (where the user types), checking every minute.
 */
const CHECK_EVERY_MS = 60_000

/** True when nothing would be cut off by a reload now. */
export function safeToReload(
  running: ReadonlyArray<unknown>,
  openViews: ReadonlyArray<unknown>,
): boolean {
  return running.length === 0 && openViews.length === 0
}

export function applyUpdatesWhenSafe(): void {
  let pending = false
  const tryApply = async () => {
    if (!pending) return
    // Loaded here: defining a storage item touches extension storage.
    const { runningConversationsStorage } = await import(
      './conversationPanelStorage'
    )
    const running = (await runningConversationsStorage.getValue()) ?? []
    const openViews = await chrome.runtime.getContexts({
      contextTypes: [
        'SIDE_PANEL' as chrome.runtime.ContextType,
        'POPUP' as chrome.runtime.ContextType,
      ],
    })
    if (safeToReload(running, openViews)) chrome.runtime.reload()
  }
  chrome.runtime.onUpdateAvailable.addListener(() => {
    pending = true
    void tryApply()
  })
  setInterval(() => void tryApply(), CHECK_EVERY_MS)
}
