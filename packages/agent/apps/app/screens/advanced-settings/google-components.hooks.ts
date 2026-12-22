import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

const COMPONENT_UPDATES_QUERY_KEY = ['sumo-google-component-updates'] as const

/**
 * Sumo's "Google component updates" switch: a browser-wide (Local State) pref,
 * off by default. While off the component updater never contacts Google, so
 * Widevine DRM and Chromium's security lists are not downloaded.
 */
export function useComponentUpdatesEnabled() {
  return useQuery({
    queryKey: COMPONENT_UPDATES_QUERY_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(
        SUMO_PREFS.COMPONENT_UPDATES_ENABLED,
      )
      // The browser registers the pref with default false.
      return pref?.value === true
    },
  })
}

export function useSetComponentUpdatesEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.COMPONENT_UPDATES_ENABLED,
        enabled,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return enabled
    },
    onSuccess: (enabled) =>
      queryClient.setQueryData(COMPONENT_UPDATES_QUERY_KEY, enabled),
  })
}
