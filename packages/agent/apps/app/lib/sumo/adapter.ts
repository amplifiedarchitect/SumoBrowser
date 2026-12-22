// biome-ignore-all lint/suspicious/noExplicitAny: Low-level browser API adapter requires flexible types
/// <reference path="./chrome-browser-os.d.ts" />

export type PrefObject = chrome.sumo.PrefObject
export type ChoosePathOptions = chrome.sumo.ChoosePathOptions
export type SelectedPath = chrome.sumo.SelectedPath
export type SyncStatus = chrome.sumo.SyncStatus
export type SyncCode = chrome.sumo.SyncCode
export type SyncDevice = chrome.sumo.SyncDevice

export class SumoAdapter {
  private static instance: SumoAdapter | null = null

  private constructor() {}

  static getInstance(): SumoAdapter {
    if (!SumoAdapter.instance) {
      SumoAdapter.instance = new SumoAdapter()
    }
    return SumoAdapter.instance
  }

  async getVersion(): Promise<string | null> {
    return new Promise<string | null>((resolve, reject) => {
      if (typeof chrome.sumo.getVersionNumber !== 'function') {
        resolve(null)
        return
      }

      chrome.sumo.getVersionNumber((version: string) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Unknown error'))
        } else {
          resolve(version)
        }
      })
    })
  }

  async getSumoVersion(): Promise<string | null> {
    return new Promise<string | null>((resolve, reject) => {
      if (typeof chrome.sumo.getSumoVersionNumber !== 'function') {
        resolve(null)
        return
      }

      chrome.sumo.getSumoVersionNumber((version: string) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Unknown error'))
        } else {
          resolve(version)
        }
      })
    })
  }

  async getPref(name: string): Promise<PrefObject> {
    if (typeof chrome.sumo?.getPref !== 'function') {
      throw new Error('getPref API not available')
    }

    return new Promise<PrefObject>((resolve, reject) => {
      chrome.sumo.getPref(name, (pref: PrefObject) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Unknown error'))
        } else {
          resolve(pref)
        }
      })
    })
  }

  async setPref(name: string, value: any, pageId?: string): Promise<boolean> {
    if (typeof chrome.sumo?.setPref !== 'function') {
      throw new Error('setPref API not available')
    }

    return new Promise<boolean>((resolve, reject) => {
      const callback = (success: boolean) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Unknown error'))
        } else {
          resolve(success)
        }
      }

      if (pageId !== undefined) {
        chrome.sumo.setPref(name, value, pageId, callback)
      } else {
        chrome.sumo.setPref(name, value, callback)
      }
    })
  }

  async choosePath(options?: ChoosePathOptions): Promise<SelectedPath | null> {
    if (typeof chrome.sumo?.choosePath !== 'function') {
      throw new Error('choosePath API not available')
    }

    return new Promise<SelectedPath | null>((resolve, reject) => {
      const callback = (result: SelectedPath | null) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Unknown error'))
        } else {
          resolve(result)
        }
      }

      if (options) {
        chrome.sumo.choosePath(options, callback)
      } else {
        chrome.sumo.choosePath(callback)
      }
    })
  }

  /** Calls a chrome.sumo function that takes a callback; rejects with lastError. */
  private call<T>(
    name: keyof typeof chrome.sumo,
    ...args: unknown[]
  ): Promise<T> {
    const fn = (chrome.sumo as any)?.[name]
    if (typeof fn !== 'function') {
      return Promise.reject(new Error(`${String(name)} API not available`))
    }
    return new Promise<T>((resolve, reject) => {
      fn(...args, (result: T) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Unknown error'))
        } else {
          resolve(result)
        }
      })
    })
  }

  /** Sumo Sync: this profile's place on its chain. */
  getSyncStatus(): Promise<SyncStatus> {
    return this.call('getSyncStatus')
  }

  /** The chain's code (a new chain's outside one) and its chain id. */
  createSyncCode(): Promise<SyncCode> {
    return this.call('createSyncCode')
  }

  getSyncChainId(code: string): Promise<string> {
    return this.call('getSyncChainId', code)
  }

  joinSyncChain(code: string): Promise<boolean> {
    return this.call('joinSyncChain', code)
  }

  leaveSyncChain(): Promise<boolean> {
    return this.call('leaveSyncChain')
  }

  removeSyncDevice(guid: string): Promise<boolean> {
    return this.call('removeSyncDevice', guid)
  }

  /** Sumo: reveals a local file or folder in the OS file manager. */
  async showItemInFolder(path: string): Promise<void> {
    if (typeof chrome.sumo?.showItemInFolder !== 'function') {
      throw new Error('showItemInFolder API not available')
    }
    return new Promise<void>((resolve, reject) => {
      chrome.sumo.showItemInFolder(path, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Unknown error'))
        } else {
          resolve()
        }
      })
    })
  }

  isAPIAvailable(method: string): boolean {
    return method in chrome.sumo
  }

  getAvailableAPIs(): string[] {
    return Object.keys(chrome.sumo).filter(
      (key) => typeof (chrome.sumo as any)[key] === 'function',
    )
  }
}

/** @public */
export const getSumoAdapter = () => SumoAdapter.getInstance()
