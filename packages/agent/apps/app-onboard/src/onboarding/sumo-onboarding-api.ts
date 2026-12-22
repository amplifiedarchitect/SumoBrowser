/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

export const SUMO_ONBOARDING_API_VERSION = 1 as const

export type SumoImportItem =
  | 'history'
  | 'bookmarks'
  | 'cookies'
  | 'passwords'
  | 'searchEngines'
  | 'autofill'
  | 'extensions'

export type SumoImportStatus =
  | 'idle'
  | 'detecting'
  | 'ready'
  | 'importing'
  | 'succeeded'
  | 'failed'
  | 'completed'

/** Native owns extension preparation independently of the browser-data importer. */
export type SumoSetupState = 'idle' | 'preparing' | 'failed' | 'ready'

export const SumoOnboardingMessage = {
  PAGE_READY: 'sumoOnboardingPageReady',
  REFRESH_SOURCES: 'sumoOnboardingRefreshSources',
  START_IMPORT: 'sumoOnboardingStartImport',
  COMPLETE: 'sumoOnboardingComplete',
  RETRY_SETUP: 'sumoOnboardingRetrySetup',
} as const

export type SumoOnboardingMessage =
  (typeof SumoOnboardingMessage)[keyof typeof SumoOnboardingMessage]

export interface SumoImportSource {
  id: string
  displayName: string
  browserName: string
  profileName: string
  accountName: string
  isManaged: boolean
  supportedItems: SumoImportItem[]
  recommendedItems: SumoImportItem[]
}

export interface SumoImportProgress {
  currentItem?: SumoImportItem
  currentSourceId?: string
  currentSourceName?: string
  completedItems: SumoImportItem[]
  totalItems: number
  completedSources?: number
  totalSources?: number
}

export interface SumoOnboardingError {
  code: string
  message: string
}

export type SumoImportSourceResultStatus = 'importing' | 'succeeded' | 'failed'

export interface SumoImportSourceResult {
  sourceId: string
  displayName: string
  status: SumoImportSourceResultStatus
}

export interface SumoOnboardingState {
  apiVersion: typeof SUMO_ONBOARDING_API_VERSION
  status: SumoImportStatus
  /** Optional under API v1 because Chromium and these resources ship separately. */
  setupState?: SumoSetupState
  sources: SumoImportSource[]
  progress?: SumoImportProgress
  error?: SumoOnboardingError
  /** Single-source imports report one per-source result. */
  results?: SumoImportSourceResult[]
}

/** Starts one source import from the visible Import action; Chromium rejects hidden/non-interactive requests for macOS keychain safety. */
export interface SumoStartImportRequest {
  sourceId: string
  items?: SumoImportItem[]
}

export interface SumoOnboardingClient {
  receiveState(state: SumoOnboardingState): void
}

export interface SumoOnboardingChrome {
  send(message: SumoOnboardingMessage, args?: unknown[]): void
}

declare global {
  interface Window {
    sumoOnboarding?: SumoOnboardingClient
  }

  const chrome: SumoOnboardingChrome
}
