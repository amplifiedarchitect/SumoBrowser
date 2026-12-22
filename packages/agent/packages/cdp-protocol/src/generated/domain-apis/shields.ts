// ── AUTO-GENERATED from CDP protocol. DO NOT EDIT. ──

import type {
  GetStatusParams,
  GetStatusResult,
  SetSiteEnabledParams,
  SetSiteEnabledResult,
  SetSiteProtectionParams,
  SetSiteProtectionResult,
} from '../domains/shields'

export interface ShieldsApi {
  // ── Commands ──

  getStatus(params?: GetStatusParams): Promise<GetStatusResult>
  setSiteEnabled(params: SetSiteEnabledParams): Promise<SetSiteEnabledResult>
  setSiteProtection(
    params: SetSiteProtectionParams,
  ): Promise<SetSiteProtectionResult>
}
