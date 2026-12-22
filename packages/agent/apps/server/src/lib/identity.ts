/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
export interface IdentityConfig {
  installId?: string
}

export class IdentityService {
  private sumoId: string | null = null

  /** Uses the canonical installation ID, with an ephemeral fallback for damaged state. */
  initialize(config: IdentityConfig): void {
    this.sumoId = normalizeInstallId(config.installId) ?? crypto.randomUUID()
  }

  getSumoId(): string {
    if (!this.sumoId) {
      throw new Error(
        'IdentityService not initialized. Call initialize() first.',
      )
    }
    return this.sumoId
  }

  isInitialized(): boolean {
    return this.sumoId !== null
  }
}

function normalizeInstallId(installId: string | undefined): string | null {
  return installId && installId.length > 0 ? installId : null
}

export const identity = new IdentityService()
