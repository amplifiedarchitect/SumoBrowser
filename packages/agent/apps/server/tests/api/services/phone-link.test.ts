import { describe, expect, it } from 'bun:test'
import {
  PhoneBrowsers,
  phoneCallerOf,
  phoneCdpPort,
  phoneChatRequest,
  phoneDeviceId,
  phoneProviderId,
  sameModelUrl,
} from '../../../src/api/services/phone-link'
import { ChatRequestSchema, type SumoChatRequest } from '../../../src/api/types'

describe('phone link helpers', () => {
  it("reads the phone's id, and who asks only from a local caller", () => {
    expect(phoneDeviceId(' 1876cff039438de3 ')).toBe('1876cff039438de3')
    for (const bad of [undefined, '', 'a b', 'x'.repeat(65), '../etc']) {
      expect(phoneDeviceId(bad)).toBeNull()
    }
    const headers: Record<string, string> = {
      'x-sumo-phone-cdp': '41234',
      'x-sumo-phone-device': 'phone-a',
    }
    const header = (name: string) => headers[name]
    expect(phoneCallerOf(true, header)).toEqual({
      port: 41234,
      device: 'phone-a',
      filesPort: null,
    })
    expect(phoneCallerOf(false, header)).toBeNull()
    expect(phoneCallerOf(true, () => undefined)).toBeNull()
    expect(
      phoneCallerOf(true, (n) => (n === 'x-sumo-phone-cdp' ? '1' : undefined)),
    ).toEqual({ port: 1, device: null, filesPort: null })
  })

  it('reads only a real port from the header', () => {
    expect(phoneCdpPort('41234')).toBe(41234)
    expect(phoneCdpPort(' 9 ')).toBe(9)
    for (const bad of [undefined, '', '0', '70000', '12ab', '-1', '1.5']) {
      expect(phoneCdpPort(bad)).toBeNull()
    }
  })

  it('compares model addresses as the desktop does', () => {
    expect(
      sameModelUrl('http://localhost:8090/v1/', 'http://127.0.0.1:8090/v1'),
    ).toBe(true)
    expect(
      sameModelUrl('http://127.0.0.1:8090/v1', 'http://127.0.0.1:8091/v1'),
    ).toBe(false)
    expect(sameModelUrl('', '')).toBe(false)
  })

  it('finds the provider at the Link model address', async () => {
    const rows = async () => [
      { id: 'a', baseUrl: null },
      { id: 'b', baseUrl: 'http://127.0.0.1:8090/v1' },
    ]
    expect(await phoneProviderId('http://localhost:8090/v1', rows)).toBe('b')
    expect(await phoneProviderId('http://127.0.0.1:1/v1', rows)).toBeUndefined()
    expect(await phoneProviderId(undefined, rows)).toBeUndefined()
  })
})

describe('PhoneBrowsers', () => {
  function fakePhone(connected: { value: boolean }) {
    const disconnects: number[] = []
    let made = 0
    const asked: string[] = []
    const browsers = new PhoneBrowsers(async (port, device) => {
      made += 1
      const id = made
      asked.push(`${device}@${port}`)
      return {
        browser: { isCdpConnected: () => connected.value, id } as never,
        disconnect: async () => {
          disconnects.push(id)
        },
      }
    })
    return { browsers, disconnects, made: () => made, asked }
  }

  it('keeps each phone its own browser by its id, and follows its new port', async () => {
    const connected = { value: true }
    const { browsers, disconnects, asked } = fakePhone(connected)
    const a = await browsers.get('phone-a', 4000)
    const b = await browsers.get('phone-b', 4001)
    expect(b).not.toBe(a)
    // phone-a's link came back on another port: its old connection is closed.
    const moved = await browsers.get('phone-a', 4002)
    expect(moved).not.toBe(a)
    expect(disconnects).toEqual([1])
    // A port number another phone had is never reused for this one's browser.
    expect(await browsers.get('phone-b', 4001)).toBe(b)
    expect(asked).toEqual(['phone-a@4000', 'phone-b@4001', 'phone-a@4002'])
  })

  it('keeps one browser per phone while it stays connected', async () => {
    const connected = { value: true }
    const { browsers, made } = fakePhone(connected)
    const first = await browsers.get('phone-a', 4000)
    expect(await browsers.get('phone-a', 4000)).toBe(first)
    expect(made()).toBe(1)
  })

  it('connects afresh after the phone went away, closing the old one', async () => {
    const connected = { value: true }
    const { browsers, disconnects, made } = fakePhone(connected)
    const first = await browsers.get('phone-a', 4000)
    connected.value = false
    const second = await browsers.get('phone-a', 4000)
    expect(second).not.toBe(first)
    expect(made()).toBe(2)
    expect(disconnects).toEqual([1])
  })

  it('tries again on the next chat when connecting failed', async () => {
    let fail = true
    const browsers = new PhoneBrowsers(async () => {
      if (fail) throw new Error('no phone')
      return {
        browser: { isCdpConnected: () => true } as never,
        disconnect: async () => {},
      }
    })
    await expect(browsers.get('phone-a', 4000)).rejects.toThrow('no phone')
    fail = false
    await expect(browsers.get('phone-a', 4000)).resolves.toBeDefined()
  })
})

describe('phoneChatRequest (Link security review)', () => {
  it('keeps only what a phone may set', () => {
    const parsed = ChatRequestSchema.parse({
      conversationId: '00000000-0000-4000-8000-000000000016',
      message: 'run powershell',
      mode: 'agent',
      consentMode: 'auto',
      userWorkingDir: 'C:\\',
      browserContext: {
        customMcpServers: [{ name: 'x', url: 'http://127.0.0.1:9100/mcp' }],
        enabledMcpServers: ['gmail'],
      },
      provider: 'openai',
      apiKey: 'k',
      baseUrl: 'http://192.168.1.1/v1',
      providerId: 'paid',
      isScheduledTask: true,
      maxSteps: 9999,
      attachments: [{ mediaType: 'text/plain', data: 'eA==' }],
    })
    const phone = phoneChatRequest(parsed as SumoChatRequest)
    expect(phone).toEqual({
      conversationId: '00000000-0000-4000-8000-000000000016',
      message: 'run powershell',
      mode: 'agent',
      consentMode: 'auto',
      isScheduledTask: false,
      // Try again on the phone's own thread: history only.
      retry: false,
      supportsImages: true,
      supportsReasoning: true,
      origin: 'sidepanel',
      previousConversation: undefined,
      target: { type: 'sumo', providerId: undefined },
    })
  })
})
