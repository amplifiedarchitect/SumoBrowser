import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAgentServerUrl } from '@/modules/sumo/agent-server-url.hooks'

/** What the agent server's /strata/status proxy returns (Strata's /health). */
export interface StrataStatus {
  supported: boolean
  reason?: string
  loaded?: boolean
  model?: string | null
  family?: string | null
}

interface StrataControlResult {
  loaded?: boolean
  unloaded?: boolean
  model?: string | null
  reason?: string
}

const statusKey = (baseUrl: string | undefined) =>
  ['strata-status', baseUrl ?? 'default'] as const

/** Load state of the Strata server behind the Strata provider. */
export function useStrataStatus(baseUrl: string | undefined, enabled: boolean) {
  const { baseUrl: serverUrl } = useAgentServerUrl()
  return useQuery({
    queryKey: [...statusKey(baseUrl), serverUrl],
    enabled: enabled && !!serverUrl,
    queryFn: async (): Promise<StrataStatus> => {
      const query = baseUrl ? `?baseUrl=${encodeURIComponent(baseUrl)}` : ''
      const response = await fetch(`${serverUrl}/strata/status${query}`)
      return (await response.json()) as StrataStatus
    },
  })
}

/** Strata's POST /load or /unload, through the agent server. */
export function useStrataControl(
  baseUrl: string | undefined,
  action: 'load' | 'unload',
) {
  const { baseUrl: serverUrl } = useAgentServerUrl()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (): Promise<StrataControlResult> => {
      if (!serverUrl) throw new Error('Agent server is not ready')
      const response = await fetch(`${serverUrl}/strata/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl }),
      })
      const result = (await response.json()) as StrataControlResult
      const done = action === 'load' ? result.loaded : result.unloaded
      if (!done) throw new Error(result.reason ?? `${action} failed`)
      return result
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: statusKey(baseUrl) }),
  })
}
