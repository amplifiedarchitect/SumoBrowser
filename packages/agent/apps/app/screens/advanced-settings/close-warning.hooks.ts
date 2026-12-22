import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

const CLOSE_WARNING_QUERY_KEY = ['sumo-close-warning'] as const

/**
 * Sumo's "Ask before closing a window with several tabs" switch: a profile
 * pref, on by default. The question's "Don't ask me again" turns it off; this
 * switch turns it back on.
 */
export function useCloseWarningEnabled() {
  return useQuery({
    queryKey: CLOSE_WARNING_QUERY_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(
        SUMO_PREFS.CLOSE_WARNING_ENABLED,
      )
      // The browser registers the pref with default true.
      return pref?.value !== false
    },
  })
}

export function useSetCloseWarningEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.CLOSE_WARNING_ENABLED,
        enabled,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return enabled
    },
    onSuccess: (enabled) =>
      queryClient.setQueryData(CLOSE_WARNING_QUERY_KEY, enabled),
  })
}
