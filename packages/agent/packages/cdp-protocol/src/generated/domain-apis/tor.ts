// ── AUTO-GENERATED from CDP protocol. DO NOT EDIT. ──

import type {
  GetStatusResult,
  NewCircuitForSiteParams,
  NewCircuitForSiteResult,
  OpenWindowParams,
  OpenWindowResult,
} from '../domains/tor'

export interface TorApi {
  // ── Commands ──

  getStatus(): Promise<GetStatusResult>
  newCircuitForSite(
    params: NewCircuitForSiteParams,
  ): Promise<NewCircuitForSiteResult>
  openWindow(params?: OpenWindowParams): Promise<OpenWindowResult>
}
