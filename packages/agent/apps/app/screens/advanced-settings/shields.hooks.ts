import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

const SHIELDS_QUERY_KEY = ['sumo-shields-enabled'] as const

/** Sumo Shields (built-in ad/tracker blocking) on/off: a browser profile pref. */
export function useShieldsEnabled() {
  return useQuery({
    queryKey: SHIELDS_QUERY_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(SUMO_PREFS.SHIELDS_ENABLED)
      // The browser registers the pref with default true.
      return pref?.value !== false
    },
  })
}

export function useSetShieldsEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.SHIELDS_ENABLED,
        enabled,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return enabled
    },
    onSuccess: (enabled) =>
      queryClient.setQueryData(SHIELDS_QUERY_KEY, enabled),
  })
}

/** The protections a site can have on or off, in the Shields panel's order. */
export const SHIELDS_PROTECTIONS = [
  { key: 'ads', label: 'Block trackers & ads' },
  { key: 'fingerprinting', label: 'Block fingerprinting' },
  { key: 'cookies', label: 'Block third-party cookies' },
  { key: 'https', label: 'Upgrade connections to HTTPS' },
] as const

export type ShieldsProtection = (typeof SHIELDS_PROTECTIONS)[number]['key']

const DEFAULT_PREFS: Record<ShieldsProtection, string> = {
  ads: SUMO_PREFS.SHIELDS_ADS,
  fingerprinting: SUMO_PREFS.SHIELDS_FINGERPRINTING,
  cookies: SUMO_PREFS.COOKIE_CONTROLS_MODE,
  https: SUMO_PREFS.SHIELDS_HTTPS_UPGRADE,
}

const SHIELDS_DEFAULTS_QUERY_KEY = ['sumo-shields-defaults'] as const

/** Each protection's default for every site. Cookies is Chromium's own setting. */
export function useShieldsDefaults() {
  return useQuery({
    queryKey: SHIELDS_DEFAULTS_QUERY_KEY,
    queryFn: async (): Promise<Record<ShieldsProtection, boolean>> => {
      const adapter = getSumoAdapter()
      const entries = await Promise.all(
        SHIELDS_PROTECTIONS.map(async ({ key }) => {
          const pref = await adapter.getPref(DEFAULT_PREFS[key])
          // The cookie mode is 0 when third-party cookies are allowed; the
          // others are booleans registered with default true.
          const on =
            key === 'cookies' ? pref?.value !== 0 : pref?.value !== false
          return [key, on] as const
        }),
      )
      return Object.fromEntries(entries) as Record<ShieldsProtection, boolean>
    },
  })
}

export function useSetShieldsDefault() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      key,
      on,
    }: {
      key: ShieldsProtection
      on: boolean
    }) => {
      const value = key === 'cookies' ? (on ? 1 : 0) : on
      const ok = await getSumoAdapter().setPref(DEFAULT_PREFS[key], value)
      if (!ok) throw new Error('the browser rejected the change')
      return { key, on }
    },
    onSuccess: ({ key, on }) =>
      queryClient.setQueryData(
        SHIELDS_DEFAULTS_QUERY_KEY,
        (old: Record<ShieldsProtection, boolean> | undefined) =>
          old ? { ...old, [key]: on } : old,
      ),
  })
}

/** A site's own settings: Shields as a whole and/or single protections. */
export interface ShieldsSite {
  host: string
  shields?: boolean
  protections: Partial<Record<ShieldsProtection, boolean>>
}

const SHIELDS_SITES_QUERY_KEY = ['sumo-shields-sites'] as const

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {}
}

/** Sites with custom settings (the address-bar switch or the panel's protections). */
export function useShieldsSites() {
  return useQuery({
    queryKey: SHIELDS_SITES_QUERY_KEY,
    queryFn: async (): Promise<ShieldsSite[]> => {
      const adapter = getSumoAdapter()
      const [sitesPref, categoriesPref] = await Promise.all([
        adapter.getPref(SUMO_PREFS.SHIELDS_SITES),
        adapter.getPref(SUMO_PREFS.SHIELDS_SITE_CATEGORIES),
      ])
      const sites = new Map<string, ShieldsSite>()
      const site = (host: string) => {
        let entry = sites.get(host)
        if (!entry) {
          entry = { host, protections: {} }
          sites.set(host, entry)
        }
        return entry
      }
      for (const [host, on] of Object.entries(asRecord(sitesPref?.value))) {
        if (typeof on === 'boolean') site(host).shields = on
      }
      for (const [host, kinds] of Object.entries(
        asRecord(categoriesPref?.value),
      )) {
        for (const [key, on] of Object.entries(asRecord(kinds))) {
          if (
            typeof on === 'boolean' &&
            SHIELDS_PROTECTIONS.some((protection) => protection.key === key)
          ) {
            site(host).protections[key as ShieldsProtection] = on
          }
        }
      }
      return [...sites.values()]
        .filter(
          (entry) =>
            entry.shields !== undefined ||
            Object.keys(entry.protections).length > 0,
        )
        .sort((a, b) => a.host.localeCompare(b.host))
    },
  })
}

/** Removes a site's own settings: the site follows the defaults again. */
export function useResetShieldsSite() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (host: string) => {
      const adapter = getSumoAdapter()
      for (const name of [
        SUMO_PREFS.SHIELDS_SITES,
        SUMO_PREFS.SHIELDS_SITE_CATEGORIES,
      ]) {
        const pref = await adapter.getPref(name)
        const value = { ...asRecord(pref?.value) }
        if (!(host in value)) continue
        delete value[host]
        if (!(await adapter.setPref(name, value))) {
          throw new Error('the browser rejected the change')
        }
      }
      return host
    },
    onSuccess: (host) =>
      queryClient.setQueryData(
        SHIELDS_SITES_QUERY_KEY,
        (old: ShieldsSite[] | undefined) =>
          old?.filter((entry) => entry.host !== host),
      ),
  })
}
