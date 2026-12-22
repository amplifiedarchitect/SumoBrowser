/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type {
  SumoImportItem,
  SumoImportProgress,
  SumoImportSource,
  SumoStartImportRequest,
} from './sumo-onboarding-api'

export const MOCK_SUMO_IMPORT_SOURCES: readonly SumoImportSource[] = [
  {
    id: 'chrome-work',
    displayName: 'Google Chrome - Work',
    browserName: 'Google Chrome',
    profileName: 'Work',
    accountName: 'work@example.com',
    isManaged: true,
    supportedItems: [
      'history',
      'bookmarks',
      'cookies',
      'passwords',
      'searchEngines',
      'autofill',
      'extensions',
    ],
    recommendedItems: [
      'history',
      'bookmarks',
      'cookies',
      'passwords',
      'searchEngines',
      'autofill',
      'extensions',
    ],
  },
  {
    id: 'chrome-personal',
    displayName: 'Google Chrome - Personal',
    browserName: 'Google Chrome',
    profileName: 'Personal',
    accountName: 'personal@example.com',
    isManaged: false,
    supportedItems: [
      'history',
      'bookmarks',
      'cookies',
      'passwords',
      'autofill',
    ],
    recommendedItems: ['history', 'bookmarks', 'cookies', 'passwords'],
  },
  {
    id: 'edge-default',
    displayName: 'Microsoft Edge - Default',
    browserName: 'Microsoft Edge',
    profileName: 'Default',
    accountName: '',
    isManaged: false,
    supportedItems: ['history', 'bookmarks', 'cookies', 'passwords'],
    recommendedItems: ['history', 'bookmarks', 'cookies'],
  },
]

export const DEFAULT_SUMO_IMPORT_SOURCE_ID =
  MOCK_SUMO_IMPORT_SOURCES[0]?.id ?? ''

const IMPORT_ITEM_LABELS: Record<string, string> = {
  history: 'History',
  bookmarks: 'Bookmarks',
  cookies: 'Signed-in sessions (cookies)',
  passwords: 'Saved passwords',
  searchEngines: 'Search engines',
  autofill: 'Autofill',
  extensions: 'Extensions',
}

function humanizeImportItem(item: string): string {
  const label = item
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
  if (!label) return 'Unknown data'
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function importItemLabel(item: string): string {
  return IMPORT_ITEM_LABELS[item] ?? humanizeImportItem(item)
}

export function importItemListLabel(items: readonly string[]): string {
  if (items.length === 0) return 'No supported data'
  return items.map(importItemLabel).join(', ')
}

export const OPTIONAL_IMPORT_ITEMS: readonly SumoImportItem[] = [
  'searchEngines',
  'extensions',
]

function isOptionalImportItem(item: SumoImportItem): boolean {
  return OPTIONAL_IMPORT_ITEMS.includes(item)
}

export function defaultImportItemsForSource(
  source: SumoImportSource,
): SumoImportItem[] {
  return source.supportedItems.filter((item) => !isOptionalImportItem(item))
}

export interface ImportSelectionSplit {
  defaultItems: SumoImportItem[]
  optionalItems: SumoImportItem[]
}

export function splitImportSelection(
  items: readonly SumoImportItem[],
): ImportSelectionSplit {
  return {
    defaultItems: items.filter((item) => !isOptionalImportItem(item)),
    optionalItems: items.filter(isOptionalImportItem),
  }
}

export function sanitizeImportSelection(
  source: SumoImportSource,
  items: readonly SumoImportItem[],
): SumoImportItem[] {
  const selectedItems = new Set(items)
  const emittedItems = new Set<SumoImportItem>()
  return source.supportedItems.filter((item) => {
    if (!selectedItems.has(item) || emittedItems.has(item)) return false
    emittedItems.add(item)
    return true
  })
}

export function selectedSourceById(
  sources: readonly SumoImportSource[],
  sourceId: string,
): SumoImportSource | undefined {
  return sources.find((source) => source.id === sourceId)
}

export interface ImportSourceSelectionChange {
  selectedSourceId: string
  selectedItems: SumoImportItem[]
}

export function importSourceSelectionChangeFor(
  sources: readonly SumoImportSource[],
  currentSourceId: string,
): ImportSourceSelectionChange | null {
  if (sources.length === 0) {
    return { selectedSourceId: '', selectedItems: [] }
  }
  if (selectedSourceById(sources, currentSourceId)) return null
  const nextSource = sources[0]
  return {
    selectedSourceId: nextSource.id,
    selectedItems: defaultImportItemsForSource(nextSource),
  }
}

export function startImportRequestFor(
  source: SumoImportSource,
  items?: readonly SumoImportItem[],
): SumoStartImportRequest | null {
  const importItems =
    items === undefined
      ? defaultImportItemsForSource(source)
      : sanitizeImportSelection(source, items)
  if (importItems.length === 0) return null
  return {
    sourceId: source.id,
    items: importItems,
  }
}

export function completedImportItemCount(
  progress: SumoImportProgress | undefined,
): number {
  return progress?.completedItems.length ?? 0
}

export function importProgressTotal(
  selectedItemCount: number,
  progress: SumoImportProgress | undefined,
): number {
  return progress?.totalItems ?? selectedItemCount
}

/** The native API omits platform; use browser platform hints, never source IDs. */
export function isMacOS(): boolean {
  if (typeof navigator === 'undefined') return false
  const client = navigator as Navigator & {
    userAgentData?: { platform?: string }
  }
  const platform = client.userAgentData?.platform || client.platform
  return /^(macOS|MacIntel|MacPPC|Mac68K)$/i.test(platform)
}

/** Match the Chrome-specific explanation only to supported encrypted data. */
export function needsMacKeychainPermission(
  isMac: boolean,
  source: SumoImportSource | undefined,
  selectedItems: readonly SumoImportItem[],
): boolean {
  if (!isMac || !source || !/^(Google )?Chrome$/i.test(source.browserName))
    return false
  return sanitizeImportSelection(source, selectedItems).some(
    (item) => item === 'cookies' || item === 'passwords',
  )
}
