import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

/** How Tor windows reach the Tor network, in the card's order. */
export const TOR_BRIDGE_MODES = [
  { key: 'off', label: 'Off: connect to Tor directly' },
  { key: 'obfs4', label: 'Built-in obfs4 bridges' },
  { key: 'snowflake', label: 'Snowflake' },
  { key: 'custom', label: 'Custom bridge lines' },
] as const

export type TorBridgeMode = (typeof TOR_BRIDGE_MODES)[number]['key']

export interface TorBridges {
  mode: TorBridgeMode
  /** The user's own bridge lines, one a line. */
  custom: string
}

const TOR_BRIDGES_QUERY_KEY = ['sumo-tor-bridges'] as const

function asMode(value: unknown): TorBridgeMode {
  return TOR_BRIDGE_MODES.some(({ key }) => key === value)
    ? (value as TorBridgeMode)
    : 'off'
}

/** Bridge lines as tor takes them: no "Bridge " prefix, no blanks or comments. */
export function bridgeLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim().replace(/^Bridge\s+/i, ''))
    .filter((line) => line && !line.startsWith('#'))
}

/** Tor bridges: Local State prefs, read when Tor starts. */
export function useTorBridges() {
  return useQuery({
    queryKey: TOR_BRIDGES_QUERY_KEY,
    queryFn: async (): Promise<TorBridges> => {
      const adapter = getSumoAdapter()
      const [mode, custom] = await Promise.all([
        adapter.getPref(SUMO_PREFS.TOR_BRIDGES),
        adapter.getPref(SUMO_PREFS.TOR_CUSTOM_BRIDGES),
      ])
      return {
        mode: asMode(mode?.value),
        custom: typeof custom?.value === 'string' ? custom.value : '',
      }
    },
  })
}

export function useSetTorBridges() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (bridges: TorBridges) => {
      if (bridges.mode === 'custom' && bridgeLines(bridges.custom).length === 0)
        throw new Error('add at least one bridge line')
      const adapter = getSumoAdapter()
      // The lines first: the mode then never points at lines not saved yet.
      if (
        !(await adapter.setPref(SUMO_PREFS.TOR_CUSTOM_BRIDGES, bridges.custom))
      )
        throw new Error('the browser rejected the bridge lines')
      if (!(await adapter.setPref(SUMO_PREFS.TOR_BRIDGES, bridges.mode)))
        throw new Error('the browser rejected the change')
      return bridges
    },
    onSuccess: (bridges) =>
      queryClient.setQueryData(TOR_BRIDGES_QUERY_KEY, bridges),
  })
}
