import { type FC, useCallback, useEffect, useState } from 'react'
import { getMcpServerUrl } from '@/lib/sumo/helpers'
import { IntegrationsSection } from './IntegrationsSection'
import { MCPServerHeader } from './MCPServerHeader'
import { MCPToolsSection } from './MCPToolsSection'
import { readMcpKey } from './mcp-key'

/** @public */
export const MCPSettingsPage: FC = () => {
  const [serverUrl, setServerUrl] = useState<string | null>(null)
  const [mcpKey, setMcpKey] = useState<string | null>(null)
  const [urlLoading, setUrlLoading] = useState(true)
  const [urlError, setUrlError] = useState<string | null>(null)

  const loadServerUrl = useCallback(async () => {
    setUrlLoading(true)
    setUrlError(null)
    try {
      setServerUrl(await getMcpServerUrl())
      setMcpKey(await readMcpKey())
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Failed to load')
    } finally {
      setUrlLoading(false)
    }
  }, [])

  useEffect(() => {
    loadServerUrl()
  }, [loadServerUrl])

  return (
    <div className="fade-in slide-in-from-bottom-5 animate-in space-y-6 duration-500">
      <MCPServerHeader
        serverUrl={serverUrl}
        mcpKey={mcpKey}
        isLoading={urlLoading}
        error={urlError}
        onServerRestart={loadServerUrl}
      />

      <IntegrationsSection serverUrl={serverUrl} mcpKey={mcpKey} />

      <MCPToolsSection />
    </div>
  )
}
