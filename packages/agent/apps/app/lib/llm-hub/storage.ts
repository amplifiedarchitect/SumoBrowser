import { localFaviconUrl } from '@/lib/getFavicons'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

/** @public */
export interface LlmHubProvider {
  name: string
  url: string
}

export async function loadProviders(): Promise<LlmHubProvider[]> {
  try {
    const adapter = getSumoAdapter()
    const providersPref = await adapter.getPref(
      SUMO_PREFS.THIRD_PARTY_LLM_PROVIDERS,
    )
    return (providersPref?.value as LlmHubProvider[]) || []
  } catch {
    return []
  }
}

export async function saveProviders(
  providers: LlmHubProvider[],
): Promise<boolean> {
  try {
    const adapter = getSumoAdapter()
    return await adapter.setPref(
      SUMO_PREFS.THIRD_PARTY_LLM_PROVIDERS,
      providers,
    )
  } catch {
    return false
  }
}

export function getFaviconUrl(url: string, size = 128): string | undefined {
  try {
    const normalized = url.trim()
    if (!normalized) return undefined
    const parsed = new URL(
      normalized.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:/)
        ? normalized
        : `https://${normalized}`,
    )
    return localFaviconUrl(parsed.origin, size)
  } catch {
    return undefined
  }
}
