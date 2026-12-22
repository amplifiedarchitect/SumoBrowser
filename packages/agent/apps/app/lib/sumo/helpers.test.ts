import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

const MCP_PORT_PREF = 'sumo.server.mcp_port'
const PROXY_PORT_PREF = 'sumo.server.proxy_port'
let originalChrome: typeof globalThis.chrome | undefined

function readPref(name: string): { value: unknown } {
  if (name === MCP_PORT_PREF) return { value: 9105 }
  if (name === PROXY_PORT_PREF) return { value: 9106 }
  return { value: null }
}

mock.module('./prefs', () => ({
  SUMO_PREFS: {
    MCP_PORT: MCP_PORT_PREF,
    PROVIDERS: 'sumo.providers',
    THIRD_PARTY_LLM_PROVIDERS: 'sumo.third_party_llm.providers',
    PROXY_PORT: PROXY_PORT_PREF,
    SERVER_PORT: 'sumo.server.server_port',
    MCP_KEY: 'sumo.server.mcp_key',
    LAUNCH_KEY: 'sumo.server.launch_key',
    RESTART_SERVER: 'sumo.server.restart_requested',
    SHOW_LLM_CHAT: 'sumo.show_llm_chat',
    SHOW_TOOLBAR_LABELS: 'sumo.show_toolbar_labels',
    VERTICAL_TABS_ENABLED: 'sumo.vertical_tabs_enabled',
  },
}))

mock.module('./adapter', () => ({
  SumoAdapter: {
    getInstance: () => ({
      getPref: async (name: string) => readPref(name),
      getSumoVersion: async () => null,
    }),
  },
  getSumoAdapter: () => ({
    getPref: async (name: string) => readPref(name),
  }),
}))

describe('Sumo helper URLs', () => {
  beforeEach(() => {
    originalChrome = globalThis.chrome
    Object.assign(globalThis, {
      chrome: {
        ...originalChrome,
        sumo: {
          ...originalChrome?.sumo,
          getPref: (
            name: string,
            resolve: (result: { value: unknown }) => void,
          ) => {
            resolve(readPref(name))
          },
        },
      },
    })
  })

  afterEach(() => {
    if (originalChrome) {
      Object.assign(globalThis, { chrome: originalChrome })
      return
    }
    Reflect.deleteProperty(globalThis, 'chrome')
  })

  it('uses the Sumo MCP port as the server URL', async () => {
    const { getAgentServerUrl } = await import('./helpers')

    await expect(getAgentServerUrl()).resolves.toBe('http://127.0.0.1:9105')
  })

  it('uses the Sumo proxy port for MCP requests', async () => {
    const { getMcpServerUrl } = await import('./helpers')

    await expect(getMcpServerUrl()).resolves.toBe('http://127.0.0.1:9106/mcp')
  })
})
