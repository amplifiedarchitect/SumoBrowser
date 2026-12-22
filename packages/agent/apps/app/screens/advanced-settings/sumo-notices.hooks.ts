import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

const NOTICES_ENABLED_QUERY_KEY = ['sumo-notices-enabled'] as const
const NOTICES_INTERVAL_QUERY_KEY = ['sumo-notices-interval'] as const

/** The rates Settings offers, in days between two notifications. */
export const NOTICE_INTERVAL_OPTIONS = [
  { days: 3, label: 'At most every 3 days' },
  { days: 7, label: 'At most once a week' },
] as const

/** The browser registers it with default 3. */
const DEFAULT_INTERVAL_DAYS = 3

/** Where "Send a tip" in the turn-off confirmation goes. */
export const SUMO_DONATE_URL = 'https://amplifiedarchitect.com/sumo/donate'

/**
 * Sumo notifications (short notices from Amplified Architect at the bottom
 * right of the screen): a browser-wide (Local State) pref, on by default.
 */
export function useNoticesEnabled() {
  return useQuery({
    queryKey: NOTICES_ENABLED_QUERY_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(SUMO_PREFS.NOTICES_ENABLED)
      return pref?.value !== false
    },
  })
}

export function useSetNoticesEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.NOTICES_ENABLED,
        enabled,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return enabled
    },
    onSuccess: (enabled) =>
      queryClient.setQueryData(NOTICES_ENABLED_QUERY_KEY, enabled),
  })
}

export function useNoticesInterval() {
  return useQuery({
    queryKey: NOTICES_INTERVAL_QUERY_KEY,
    queryFn: async (): Promise<number> => {
      const pref = await getSumoAdapter().getPref(
        SUMO_PREFS.NOTICES_INTERVAL_DAYS,
      )
      return typeof pref?.value === 'number'
        ? pref.value
        : DEFAULT_INTERVAL_DAYS
    },
  })
}

export function useSetNoticesInterval() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (days: number) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.NOTICES_INTERVAL_DAYS,
        days,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return days
    },
    onSuccess: (days) =>
      queryClient.setQueryData(NOTICES_INTERVAL_QUERY_KEY, days),
  })
}
