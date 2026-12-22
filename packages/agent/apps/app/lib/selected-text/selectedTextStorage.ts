import { storage } from '@wxt-dev/storage'
import { withTabSelection } from './tab-selection'

export interface SelectedTextData {
  text: string
  pageUrl: string
  pageTitle: string
  tabId: number
  timestamp: number
}

/** Map of tabId → selected text. Each tab's selection is independent. */
export const selectedTextStorage = storage.defineItem<
  Record<string, SelectedTextData>
>('local:selectedTextMap', { defaultValue: {} })

export async function setTabSelection(
  tabId: number,
  selection: Omit<SelectedTextData, 'tabId' | 'timestamp'> | null,
): Promise<void> {
  const map = await selectedTextStorage.getValue()
  const next = withTabSelection(map, tabId, selection)
  if (next !== map) await selectedTextStorage.setValue(next)
}
