import { useEffect, useMemo, useState } from 'react'

export interface UseAvailableTabsOptions {
  enabled: boolean
  filterText?: string
  /** Tabs already attached: listed first, even from another window. */
  selectedTabs?: chrome.tabs.Tab[]
}

/**
 * A tab the agent can read and act in: a web page or a file on the computer
 * (the file a run made and opened).
 */
export function isWorkableTab(tab: chrome.tabs.Tab): boolean {
  const url = tab.url || tab.pendingUrl || ''
  return /^(https?|file):/.test(url)
}

export interface UseAvailableTabsResult {
  tabs: chrome.tabs.Tab[]
  allTabs: chrome.tabs.Tab[]
  isLoading: boolean
}

export function useAvailableTabs({
  enabled,
  filterText = '',
  selectedTabs = [],
}: UseAvailableTabsOptions): UseAvailableTabsResult {
  const [windowTabs, setWindowTabs] = useState<chrome.tabs.Tab[]>([])
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    if (!enabled) return

    let cancelled = false
    setIsLoading(true)

    chrome.tabs
      .query({ currentWindow: true })
      .then((currentWindowTabs) => {
        if (cancelled) return
        setWindowTabs(
          currentWindowTabs
            .filter(isWorkableTab)
            .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0)),
        )
        setIsLoading(false)
      })
      .catch((_error) => {
        if (cancelled) return
        setWindowTabs([])
        setIsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [enabled])

  // The attached tabs first (in the order they were attached), then the rest
  // of this window's, the most recently used first.
  const selectedKey = selectedTabs.map((t) => t.id).join(',')
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the ids
  const allTabs = useMemo(() => {
    const ids = new Set(selectedTabs.map((t) => t.id))
    const pinned = selectedTabs.map(
      (t) => windowTabs.find((w) => w.id === t.id) ?? t,
    )
    return [...pinned, ...windowTabs.filter((t) => !ids.has(t.id))]
  }, [windowTabs, selectedKey])

  const tabs = useMemo(() => {
    if (!filterText) return allTabs
    const search = filterText.toLowerCase()
    return allTabs.filter(
      (tab) =>
        tab.title?.toLowerCase().includes(search) ||
        tab.url?.toLowerCase().includes(search),
    )
  }, [allTabs, filterText])

  return { tabs, allTabs, isLoading }
}
