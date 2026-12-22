import { afterEach, describe, expect, it } from 'bun:test'
import { within } from '../src/collector'
import { canReadDiagnostics, collectBrowserDiagnostics } from '../src/extension'

const original = globalThis.chrome
afterEach(() => {
  globalThis.chrome = original
})

describe('diagnostics browser boundary', () => {
  it("only the extension's own pages read diagnostics", () => {
    expect(
      canReadDiagnostics({ id: 'adlpneommgkgeanpaekgoaolcpncohkf' }, 'app'),
    ).toBe(false)
    expect(canReadDiagnostics({ id: 'other' }, 'app')).toBe(false)
    expect(canReadDiagnostics({ url: 'https://example.com' }, 'app')).toBe(
      false,
    )
    expect(
      canReadDiagnostics({ id: 'app', url: 'https://example.com' }, 'app'),
    ).toBe(false)
    expect(
      canReadDiagnostics(
        { id: 'app', url: 'chrome-extension://app/app.html' },
        'app',
      ),
    ).toBe(true)
  })
  it('maps both native version functions correctly when the server fails, and messages no other extension', async () => {
    let sent = 0
    globalThis.chrome = {
      runtime: {
        getManifest: () => ({ version: 'extension-version' }),
        getPlatformInfo: async () => ({ os: 'mac', arch: 'arm64' }),
        sendMessage: async () => {
          sent += 1
        },
      },
      sumo: {
        getVersionNumber: (callback: (value: string) => void) =>
          callback('chromium-version'),
        getSumoVersionNumber: (callback: (value: string) => void) =>
          callback('sumo-version'),
      },
      system: {
        cpu: {
          getInfo: async () => ({
            modelName: 'Example CPU',
            numOfProcessors: 8,
          }),
        },
        memory: {
          getInfo: async () => ({ capacity: 4096, availableCapacity: 2048 }),
        },
      },
    } as unknown as typeof chrome
    const snapshot = await collectBrowserDiagnostics('sumo', async () => {
      throw new Error('server unavailable')
    })
    expect(snapshot.versions).toEqual({
      sumo: 'sumo-version',
      chromium: 'chromium-version',
      server: null,
      appExtension: 'extension-version',
    })
    expect(sent).toBe(0)
    expect(snapshot.system.os).toBe('macOS')
    expect(snapshot.system.osVersion).toBeNull()
    expect(snapshot.memory.availableBytes).toBe(2048)
  })
  it('bounds a source which never answers', async () => {
    await expect(within(() => new Promise(() => {}), 5)).rejects.toThrow(
      'timed out',
    )
  })
})
