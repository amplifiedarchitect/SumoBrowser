import { getSumoAdapter } from './adapter'
import { SUMO_PREFS } from './prefs'

class McpPortError extends Error {
  constructor() {
    super('MCP server port not configured.')
    this.name = 'McpPortError'
  }
}

/**
 * Returns the local Sumo server base URL for chat and agent APIs.
 * Sumo publishes this through the unified MCP/server-port preference.
 */
export async function getAgentServerUrl(): Promise<string> {
  const port = await getMcpPort()
  return `http://127.0.0.1:${port}`
}

async function getMcpPort(): Promise<number> {
  try {
    const adapter = getSumoAdapter()
    const pref = await adapter.getPref(SUMO_PREFS.MCP_PORT)

    if (pref?.value && typeof pref.value === 'number') {
      return pref.value
    }
  } catch {
    // Sumo API not available
  }

  throw new McpPortError()
}

/** Returns the MCP proxy endpoint for local server connections. */
export async function getMcpServerUrl(): Promise<string> {
  const port = await getProxyPort()
  return `http://127.0.0.1:${port}/mcp`
}

class ProxyPortError extends Error {
  constructor() {
    super('Proxy server port not configured.')
    this.name = 'ProxyPortError'
  }
}

export async function getProxyPort(): Promise<number> {
  try {
    const adapter = getSumoAdapter()
    const pref = await adapter.getPref(SUMO_PREFS.PROXY_PORT)

    if (pref?.value && typeof pref.value === 'number') {
      return pref.value
    }
  } catch {
    // Sumo API not available
  }

  throw new ProxyPortError()
}
