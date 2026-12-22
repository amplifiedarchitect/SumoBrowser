// ── AUTO-GENERATED from CDP protocol. DO NOT EDIT. ──

import type { BrowserContextID, TabID } from './browser'
import type { TargetID } from './target'

// ══ Types ══

export interface BlockedHost {
  host: string
  count: number
}

export type Protection = 'ads' | 'fingerprinting' | 'cookies' | 'https'

export interface Protections {
  ads: boolean
  fingerprinting: boolean
  cookies: boolean
  https: boolean
}

export interface SiteStatus {
  host: string
  enabled: boolean
  siteOverride: boolean
  globalEnabled: boolean
  protections: Protections
  blockedCount?: number
  blockedHosts?: BlockedHost[]
}

// ══ Commands ══

export interface GetStatusParams {
  targetId?: TargetID
  tabId?: TabID
  url?: string
  browserContextId?: BrowserContextID
}

export interface GetStatusResult {
  status: SiteStatus
}

export interface SetSiteEnabledParams {
  enabled: boolean
  targetId?: TargetID
  tabId?: TabID
  url?: string
  reload?: boolean
  browserContextId?: BrowserContextID
}

export interface SetSiteEnabledResult {
  status: SiteStatus
}

export interface SetSiteProtectionParams {
  protection: Protection
  enabled: boolean
  targetId?: TargetID
  tabId?: TabID
  url?: string
  reload?: boolean
  browserContextId?: BrowserContextID
}

export interface SetSiteProtectionResult {
  status: SiteStatus
}
