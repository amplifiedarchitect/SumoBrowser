// biome-ignore-all lint/suspicious/noExplicitAny: Browser API type definitions require flexible types
declare namespace chrome.sumo {
  interface PrefObject {
    key: string
    type: string
    value: any
  }

  function getPref(name: string, callback: (pref: PrefObject) => void): void

  function setPref(
    name: string,
    value: any,
    pageId: string,
    callback: (success: boolean) => void,
  ): void
  function setPref(
    name: string,
    value: any,
    callback: (success: boolean) => void,
  ): void

  function getVersionNumber(callback: (version: string) => void): void

  function getSumoVersionNumber(callback: (version: string) => void): void

  type SelectionType = 'file' | 'folder'

  interface ChoosePathOptions {
    type?: SelectionType
    title?: string
    startingDirectory?: string
  }

  interface SelectedPath {
    path: string
    name: string
  }

  function choosePath(
    options: ChoosePathOptions,
    callback: (result: SelectedPath | null) => void,
  ): void
  function choosePath(callback: (result: SelectedPath | null) => void): void

  /** Sumo: reveal a local file or folder in the OS file manager. */
  function showItemInFolder(path: string, callback?: () => void): void

  /** Sumo Sync (only Sumo's agent extension may call these). */
  interface SyncDevice {
    guid: string
    name: string
    type: string
    os: string
    /** seconds since the epoch */
    lastUpdated: number
    isCurrentDevice: boolean
    supportsSelfDelete: boolean
  }

  interface SyncStatus {
    available: boolean
    /** lowercase hex; "" outside a chain */
    chainId: string
    active: boolean
    serverUrl: string
    devices: SyncDevice[]
  }

  interface SyncCode {
    /** time-limited words (a day) */
    code: string
    chainId: string
    /** the seed itself, 24 words */
    seed: string
  }

  function getSyncStatus(callback: (status: SyncStatus) => void): void
  function createSyncCode(callback: (result: SyncCode) => void): void
  function getSyncChainId(
    code: string,
    callback: (chainId: string) => void,
  ): void
  function joinSyncChain(code: string, callback: (done: boolean) => void): void
  function leaveSyncChain(callback: (done: boolean) => void): void
  function removeSyncDevice(
    guid: string,
    callback: (done: boolean) => void,
  ): void
}

declare namespace chrome.sidePanel {
  interface SumoToggleOptions {
    tabId: number
    open?: boolean
  }

  interface SumoToggleResult {
    opened: boolean
  }

  interface SumoIsOpenOptions {
    tabId: number
  }

  function sumoToggle(options: SumoToggleOptions): Promise<SumoToggleResult>
  function sumoToggle(
    options: SumoToggleOptions,
    callback: (result: SumoToggleResult) => void,
  ): void

  function sumoIsOpen(options: SumoIsOpenOptions): Promise<boolean>
  function sumoIsOpen(
    options: SumoIsOpenOptions,
    callback: (isOpen: boolean) => void,
  ): void

  function close(options: CloseOptions): Promise<void>
  function close(options: CloseOptions, callback: () => void): void

  const onClosed: chrome.events.Event<(info: PanelClosedInfo) => void>
}
