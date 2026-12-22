// ── AUTO-GENERATED from CDP protocol. DO NOT EDIT. ──

import type { BrowserContextID } from './browser'
import type { TargetID } from './target'

// ══ Types ══

export interface Status {
  state: string
  progress: number
  socksPort: number
  error?: string
}

// ══ Commands ══

export interface GetStatusResult {
  status: Status
}

export interface NewCircuitForSiteParams {
  targetId: TargetID
}

export interface NewCircuitForSiteResult {
  status: Status
}

export interface OpenWindowParams {
  url?: string
  browserContextId?: BrowserContextID
}

export interface OpenWindowResult {
  targetId: TargetID
  status: Status
}
