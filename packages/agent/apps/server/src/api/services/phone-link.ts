/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { PhoneCdpBackend } from '@sumo/browser-core/backends/phone-cdp'
import { Browser } from '@sumo/browser-core/browser'
import { launchKeyHeaders } from '../../lib/server-keys'
import type { SumoChatRequest } from '../types'

/**
 * SumoLink's phone chats. SumoLink (packages/link) passes a
 * paired phone's /chat to this server with two headers: the local port where the
 * phone's browser answers CDP, and the model the user picked for the phone. The
 * chat then runs here like any other, its tools acting on the phone's browser,
 * and is stored with the rest, so History lists it on the phone and the desktop.
 */
export const PHONE_CDP_HEADER = 'x-sumo-phone-cdp'
export const PHONE_MODEL_HEADER = 'x-sumo-phone-model'
/**
 * The paired phone's id (SumoLink 0.2.1). A phone's chats, its History and its
 * browser connection are its own by this id, never by the port.
 */
export const PHONE_DEVICE_HEADER = 'x-sumo-phone-device'
/** The port on the phone that opens the PC folder's files there; absent from an older app. */
export const PHONE_FILES_HEADER = 'x-sumo-phone-files'

/** The paired phone a request comes from, as SumoLink names it. */
export interface PhoneCaller {
  port: number
  /** Null from a SumoLink older than 0.2.1, which named no phone. */
  device: string | null
  /** The phone's port for the PC folder's files; null from an app before it. */
  filesPort?: number | null
}

/**
 * The phone asking, from SumoLink's headers on a local request; null for the
 * desktop (any request without SumoLink's port header).
 */
export function phoneCallerOf(
  local: boolean,
  header: (name: string) => string | undefined,
): PhoneCaller | null {
  if (!local) return null
  const port = phoneCdpPort(header(PHONE_CDP_HEADER))
  if (port === null) return null
  return {
    port,
    device: phoneDeviceId(header(PHONE_DEVICE_HEADER)),
    filesPort: phoneCdpPort(header(PHONE_FILES_HEADER)),
  }
}

/** The phone's id from its header; null when absent or not an id. */
export function phoneDeviceId(header: string | undefined): string | null {
  const id = header?.trim()
  return id && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null
}

/** The phone's CDP port from its header; null when absent or not a port. */
export function phoneCdpPort(header: string | undefined): number | null {
  if (!header || !/^\d{1,5}$/.test(header.trim())) return null
  const port = Number(header.trim())
  return port >= 1 && port <= 65535 ? port : null
}

interface PhoneConnection {
  browser: Browser
  disconnect(): Promise<void>
}

async function connectPhone(
  port: number,
  device: string,
): Promise<PhoneConnection> {
  // SumoLink lets a connection into the port only when it names the phone
  // the port is for, so a reconnect never lands in another phone's browser.
  const cdp = new PhoneCdpBackend({
    port,
    // ...and the agent server's launch key: the port admits only this server.
    headers: { [PHONE_DEVICE_HEADER]: device, ...launchKeyHeaders() },
  })
  await cdp.connect()
  return { browser: new Browser(cdp), disconnect: () => cdp.disconnect() }
}

interface KnownPhone {
  port: number
  connection: Promise<PhoneConnection>
}

/**
 * One browser per paired phone, by its id, kept while its link stays up. A
 * phone that went away (the app closed, the link dropped) is connected afresh
 * on its next chat, at the port SumoLink gives it now.
 */
export class PhoneBrowsers {
  private readonly phones = new Map<string, KnownPhone>()

  constructor(
    private readonly connect: (
      port: number,
      device: string,
    ) => Promise<PhoneConnection> = connectPhone,
  ) {}

  async get(device: string, port: number): Promise<Browser> {
    const known = this.phones.get(device)
    if (known) {
      const phone = await known.connection.catch(() => null)
      if (known.port === port && phone?.browser.isCdpConnected()) {
        return phone.browser
      }
      if (this.phones.get(device) === known) this.phones.delete(device)
      void phone?.disconnect().catch(() => undefined)
    }
    const fresh: KnownPhone = { port, connection: this.connect(port, device) }
    this.phones.set(device, fresh)
    fresh.connection.catch(() => {
      if (this.phones.get(device) === fresh) this.phones.delete(device)
    })
    return (await fresh.connection).browser
  }
}

/** Two model addresses are the same server (as the desktop's SumoLink line compares them). */
export function sameModelUrl(a: string, b: string): boolean {
  const norm = (u: string) => {
    try {
      const x = new URL(u.trim())
      const host = x.hostname === 'localhost' ? '127.0.0.1' : x.hostname
      return `${x.protocol}//${host}:${x.port}${x.pathname.replace(/\/+$/, '')}`
    } catch {
      return u.trim().replace(/\/+$/, '')
    }
  }
  return a !== '' && b !== '' && norm(a) === norm(b)
}

/**
 * The provider a phone chat uses: the user's stored model provider at the address
 * they ticked for SumoLink. Undefined when none matches (the chat then takes the
 * selected provider, as any chat that names none).
 */
export async function phoneProviderId(
  modelUrl: string | undefined,
  providers: () => Promise<{ id: string; baseUrl?: string | null }[]>,
): Promise<string | undefined> {
  if (!modelUrl) return undefined
  const rows = await providers()
  return rows.find((row) => row.baseUrl && sameModelUrl(row.baseUrl, modelUrl))
    ?.id
}

/**
 * A phone's chat, rebuilt from the fields a phone may set. A desktop chat may name a working folder on the PC (which brings its
 * shell and file tools), MCP servers by URL, connected apps, a provider, key
 * or base URL, a scheduled run; a paired phone, or one in a thief's hands, may
 * not: its chat acts on the phone's own browser with the model ticked for
 * SumoLink. SumoLink sends only these fields too (packages/link agent.go).
 */
export function phoneChatRequest(request: SumoChatRequest): SumoChatRequest {
  return {
    conversationId: request.conversationId,
    message: request.message,
    mode: request.mode,
    consentMode: request.consentMode,
    // The schema's defaults (api/types.ts): not the phone's to change.
    isScheduledTask: false,
    // Try again on the phone goes on from the failed turn too.
    retry: request.retry,
    supportsImages: true,
    supportsReasoning: true,
    origin: 'sidepanel',
    previousConversation: undefined,
    target: { type: 'sumo', providerId: undefined },
  }
}
