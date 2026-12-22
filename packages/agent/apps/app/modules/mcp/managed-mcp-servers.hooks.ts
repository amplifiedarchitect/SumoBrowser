import useSWR from 'swr'
import { Feature, isSumoDisabledFeature } from '@/lib/sumo/capabilities'
import { useAgentServerUrl } from '@/modules/sumo/agent-server-url.hooks'

interface McpServerResponse {
  servers: {
    name: string
    description: string
  }[]
  count: number
}

const getAllManagedServers = async ([hostUrl]: [hostUrl: string]) => {
  const response = await fetch(`${hostUrl}/klavis/servers`)
  const servers = (await response.json()) as McpServerResponse
  return servers
}

export const useGetMCPServersList = () => {
  const { baseUrl: agentServerUrl } = useAgentServerUrl()

  const enabled =
    !!agentServerUrl && !isSumoDisabledFeature(Feature.MANAGED_MCP_SUPPORT)
  return useSWR(
    enabled ? [agentServerUrl, 'klavis/servers'] : null,
    getAllManagedServers,
    {
      keepPreviousData: true,
    },
  )
}
