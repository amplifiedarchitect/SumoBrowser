import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

const AUTOMATION_TAB_LIMIT_QUERY_KEY = ['sumo-automation-tab-limit'] as const

/**
 * Sumo's "Limit tabs opened by automation" switch: a browser-wide (Local State)
 * pref, on by default. While on, automation over CDP may open 5 tabs every 10
 * seconds; tabs a person opens are never limited.
 */
export function useAutomationTabLimitEnabled() {
  return useQuery({
    queryKey: AUTOMATION_TAB_LIMIT_QUERY_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(
        SUMO_PREFS.AUTOMATION_TAB_LIMIT_ENABLED,
      )
      // The browser registers the pref with default true.
      return pref?.value !== false
    },
  })
}

export function useSetAutomationTabLimitEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.AUTOMATION_TAB_LIMIT_ENABLED,
        enabled,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return enabled
    },
    onSuccess: (enabled) =>
      queryClient.setQueryData(AUTOMATION_TAB_LIMIT_QUERY_KEY, enabled),
  })
}
