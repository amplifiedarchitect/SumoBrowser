import type { SelectedTextData } from './selectedTextStorage'

/** Sets one tab's selection, or removes it when there is none. */
export function withTabSelection(
  map: Record<string, SelectedTextData>,
  tabId: number,
  selection: Omit<SelectedTextData, 'tabId' | 'timestamp'> | null,
  now = Date.now(),
): Record<string, SelectedTextData> {
  const { [String(tabId)]: previous, ...rest } = map
  if (!selection?.text) return previous ? rest : map
  return { ...rest, [String(tabId)]: { ...selection, tabId, timestamp: now } }
}
