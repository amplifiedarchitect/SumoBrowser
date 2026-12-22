/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { MOCK_SUMO_IMPORT_SOURCES } from './onboarding-v2.helpers'
import {
  SUMO_ONBOARDING_API_VERSION,
  type SumoImportProgress,
  type SumoImportSource,
  type SumoImportSourceResult,
  type SumoOnboardingChrome,
  SumoOnboardingMessage,
  type SumoOnboardingState,
  type SumoSetupState,
  type SumoStartImportRequest,
} from './sumo-onboarding-api'

export interface SumoOnboardingBridge {
  isMock: boolean
  complete(): void
  pageReady(): void
  refreshSources(): void
  retrySetup(): void
  registerReceiver(
    receiveState: (state: SumoOnboardingState) => void,
  ): () => void
  startImport(request: SumoStartImportRequest): void
}

interface SumoOnboardingBridgeOptions {
  chrome?: SumoOnboardingChrome | null
  mockTiming?: 'delayed' | 'sync'
  /** Explicit preview outcome; setup never infers readiness from a timer. */
  mockSetupResult?: Exclude<SumoSetupState, 'idle'>
}

const MOCK_READY_DELAY_MS = 250
const MOCK_PROGRESS_DELAY_MS = 650
const MOCK_SUCCESS_DELAY_MS = 1300

function getHostWindow(): Window | undefined {
  if (typeof window === 'undefined') return undefined
  return window
}

function getChromeBridge(
  chromeOverride: SumoOnboardingChrome | null | undefined,
): SumoOnboardingChrome | null {
  if (chromeOverride !== undefined) return chromeOverride
  const candidate = (
    globalThis as typeof globalThis & {
      chrome?: SumoOnboardingChrome
    }
  ).chrome
  return typeof candidate?.send === 'function' ? candidate : null
}

function createState(
  status: SumoOnboardingState['status'],
  progress?: SumoImportProgress,
  results?: SumoImportSourceResult[],
): SumoOnboardingState {
  return {
    apiVersion: SUMO_ONBOARDING_API_VERSION,
    status,
    sources: [...MOCK_SUMO_IMPORT_SOURCES],
    ...(progress ? { progress } : {}),
    ...(results ? { results } : {}),
  }
}

function emitMockState(state: SumoOnboardingState) {
  getHostWindow()?.sumoOnboarding?.receiveState(state)
}

function scheduleMockState(state: SumoOnboardingState, delayMs: number) {
  const hostWindow = getHostWindow()
  const schedule = hostWindow?.setTimeout ?? globalThis.setTimeout
  schedule(() => emitMockState(state), delayMs)
}

function recommendedItemsFor(request: SumoStartImportRequest) {
  if (request.items?.length) return request.items
  return (
    MOCK_SUMO_IMPORT_SOURCES.find((source) => source.id === request.sourceId)
      ?.recommendedItems ?? []
  )
}

function mockSourceFor(request: SumoStartImportRequest) {
  return MOCK_SUMO_IMPORT_SOURCES.find(
    (source) => source.id === request.sourceId,
  )
}

function sourceDisplayNameFor(
  request: SumoStartImportRequest,
  source: SumoImportSource | undefined,
) {
  return source?.displayName ?? request.sourceId
}

function emitMockImport(request: SumoStartImportRequest, sync: boolean) {
  const items = recommendedItemsFor(request)
  const source = mockSourceFor(request)
  const sourceName = sourceDisplayNameFor(request, source)
  const started = createState(
    'importing',
    {
      currentItem: items[0],
      currentSourceId: request.sourceId,
      currentSourceName: sourceName,
      completedItems: [],
      totalItems: items.length,
      completedSources: 0,
      totalSources: 1,
    },
    [
      {
        sourceId: request.sourceId,
        displayName: sourceName,
        status: 'importing',
      },
    ],
  )
  const halfway = createState(
    'importing',
    {
      currentItem: items[1],
      currentSourceId: request.sourceId,
      currentSourceName: sourceName,
      completedItems: items.slice(0, 1),
      totalItems: items.length,
      completedSources: 0,
      totalSources: 1,
    },
    [
      {
        sourceId: request.sourceId,
        displayName: sourceName,
        status: 'importing',
      },
    ],
  )
  const succeeded = createState(
    'succeeded',
    {
      completedItems: items,
      totalItems: items.length,
      completedSources: 1,
      totalSources: 1,
    },
    [
      {
        sourceId: request.sourceId,
        displayName: sourceName,
        status: 'succeeded',
      },
    ],
  )

  emitMockState(started)
  if (sync) {
    emitMockState(halfway)
    emitMockState(succeeded)
    return
  }
  scheduleMockState(halfway, MOCK_PROGRESS_DELAY_MS)
  scheduleMockState(succeeded, MOCK_SUCCESS_DELAY_MS)
}

/** Creates the Chromium WebUI bridge, falling back to mock state in Vite. */
export function createSumoOnboardingBridge(
  options: SumoOnboardingBridgeOptions = {},
): SumoOnboardingBridge {
  const chromeBridge = getChromeBridge(options.chrome)
  const isMock = !chromeBridge
  const mockIsSync = options.mockTiming === 'sync'

  let currentState: SumoOnboardingState | undefined
  let receiver: ((state: SumoOnboardingState) => void) | undefined
  let completionRequested = false

  function updateState(state: SumoOnboardingState) {
    // Older native snapshots omit setupState. Keep the local handoff visible
    // without changing importer status/error or requiring both releases at once.
    const setupState = state.setupState ?? currentState?.setupState
    currentState = { ...state, ...(setupState ? { setupState } : {}) }
    if (currentState.setupState && currentState.setupState !== 'idle') {
      completionRequested = true
    }
    receiver?.(currentState)
  }

  function requestSetup(message: SumoOnboardingMessage) {
    const state = currentState ?? {
      apiVersion: SUMO_ONBOARDING_API_VERSION,
      status: 'idle',
      sources: [],
    }
    // Latch and notify before chrome.send: native can reply synchronously, and
    // its failure must win over optimistic preparing. Navigation belongs to
    // Chromium after extension readiness, even when setupState becomes ready.
    updateState({ ...state, setupState: 'preparing' })
    if (chromeBridge) {
      chromeBridge.send(message)
      return
    }
    if (options.mockSetupResult && options.mockSetupResult !== 'preparing') {
      updateState({ ...state, setupState: options.mockSetupResult })
    }
  }

  return {
    isMock,
    complete() {
      if (completionRequested) return
      requestSetup(SumoOnboardingMessage.COMPLETE)
    },
    retrySetup() {
      // Import failure cannot enable this action. A pending retry consumes the
      // setup failure immediately, so rapid repeated clicks send only once.
      if (currentState?.setupState !== 'failed') return
      requestSetup(SumoOnboardingMessage.RETRY_SETUP)
    },
    pageReady() {
      if (!isMock) {
        chromeBridge.send(SumoOnboardingMessage.PAGE_READY)
        return
      }
      emitMockState(createState('detecting'))
      if (mockIsSync) {
        emitMockState(createState('ready'))
        return
      }
      scheduleMockState(createState('ready'), MOCK_READY_DELAY_MS)
    },
    refreshSources() {
      if (!isMock) {
        chromeBridge.send(SumoOnboardingMessage.REFRESH_SOURCES)
        return
      }
      emitMockState(createState('detecting'))
      if (mockIsSync) {
        emitMockState(createState('ready'))
        return
      }
      scheduleMockState(createState('ready'), MOCK_READY_DELAY_MS)
    },
    registerReceiver(receiveState) {
      const hostWindow = getHostWindow()
      if (!hostWindow) return () => undefined
      const previousClient = hostWindow.sumoOnboarding
      const previousReceiver = receiver
      receiver = receiveState
      const client = { receiveState: updateState }
      hostWindow.sumoOnboarding = client
      // Effect reattachment (including StrictMode) must not lose a synchronous
      // pageReady snapshot or issue another completion request.
      if (currentState) receiveState(currentState)
      return () => {
        if (hostWindow.sumoOnboarding !== client) return
        receiver = previousReceiver
        if (previousClient) {
          hostWindow.sumoOnboarding = previousClient
          return
        }
        delete hostWindow.sumoOnboarding
      }
    },
    startImport(request) {
      if (request.items && request.items.length === 0) return
      if (currentState?.status === 'importing') return
      if (!isMock) {
        const source = currentState?.sources.find(
          (source) => source.id === request.sourceId,
        )
        // Publish before chrome.send: this locks Copy/Skip during the native
        // handoff and prevents duplicate submissions. Native failures replace
        // this snapshot and permit retry, including synchronous replies.
        // Keep send on the click stack: Chromium requires recent interaction.
        updateState({
          apiVersion: SUMO_ONBOARDING_API_VERSION,
          ...currentState,
          status: 'importing',
          sources: currentState?.sources ?? [],
          error: undefined,
          progress: {
            currentSourceId: request.sourceId,
            currentSourceName: source?.displayName,
            completedItems: [],
            totalItems:
              request.items?.length ?? source?.recommendedItems.length ?? 0,
          },
          results: [],
        })
        chromeBridge.send(SumoOnboardingMessage.START_IMPORT, [request])
        return
      }
      emitMockImport(request, mockIsSync)
    },
  }
}
