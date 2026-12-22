import { Check, Copy, Loader2, RefreshCw, Server } from 'lucide-react'
import { type FC, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { MCP_SERVER_RESTARTED_EVENT } from '@/lib/constants/analyticsEvents'
import { track } from '@/lib/metrics/track'
import { makeNewMcpKey, maskMcpKey } from './mcp-key'
import { ServerPortEditor } from './ServerPortEditor'
import { waitForServerHealth } from './server-health'

export interface MCPServerHeaderProps {
  serverUrl: string | null
  /** The MCP port's key. */
  mcpKey: string | null
  isLoading: boolean
  error: string | null
  onServerRestart?: () => void
}

export const MCPServerHeader: FC<MCPServerHeaderProps> = ({
  serverUrl,
  mcpKey,
  isLoading,
  error,
  onServerRestart,
}) => {
  const [isCopied, setIsCopied] = useState(false)
  const [isRestarting, setIsRestarting] = useState(false)
  const [isKeyCopied, setIsKeyCopied] = useState(false)
  const [confirmNewKey, setConfirmNewKey] = useState(false)
  const [isMakingKey, setIsMakingKey] = useState(false)

  const handleCopyKey = async () => {
    if (!mcpKey) return
    try {
      await navigator.clipboard.writeText(mcpKey)
      setIsKeyCopied(true)
      setTimeout(() => setIsKeyCopied(false), 2000)
    } catch {
      // Clipboard API failed
    }
  }

  const handleNewKey = async () => {
    setIsMakingKey(true)
    try {
      await makeNewMcpKey(mcpKey)
      const healthy = await waitForServerHealth()
      if (healthy) {
        toast.success('New key created. The previous key no longer works.')
      } else {
        toast.error('New key created, but the server did not restart.')
      }
      onServerRestart?.()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not create a new key',
      )
    } finally {
      setIsMakingKey(false)
    }
  }

  const handleCopy = async () => {
    if (!serverUrl) return
    try {
      await navigator.clipboard.writeText(serverUrl)
      setIsCopied(true)
      setTimeout(() => setIsCopied(false), 2000)
    } catch {
      // Clipboard API failed
    }
  }

  const handleRestart = async () => {
    setIsRestarting(true)
    try {
      const { getSumoAdapter } = await import('@/lib/sumo/adapter')
      const { SUMO_PREFS } = await import('@/lib/sumo/prefs')
      const adapter = getSumoAdapter()
      await adapter.setPref(SUMO_PREFS.RESTART_SERVER, true)

      const healthy = await waitForServerHealth()
      if (healthy) {
        track(MCP_SERVER_RESTARTED_EVENT)
        toast.success('Server restarted successfully')
        onServerRestart?.()
      } else {
        toast.error('Server did not respond. Try restarting the browser.')
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to restart server',
      )
    } finally {
      setIsRestarting(false)
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-6 shadow-sm transition-all hover:shadow-md">
      <div className="flex items-start gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-blue)]/10">
          <Server className="h-6 w-6 text-[var(--accent-blue)]" />
        </div>
        <div className="flex-1">
          <div className="mb-1 flex items-center justify-between">
            <h2 className="font-semibold text-xl">Sumo MCP Server</h2>
          </div>
          <p className="mb-6 text-muted-foreground text-sm">
            Connect Sumo to MCP clients like Claude Code, Gemini CLI and others.
          </p>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="whitespace-nowrap font-medium text-sm">
              Server URL:
            </span>
            <div className="flex flex-1 items-center gap-2">
              <div className="flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm sm:max-w-md">
                {isLoading ? (
                  <span className="text-muted-foreground">Loading...</span>
                ) : error ? (
                  <span className="text-destructive">{error}</span>
                ) : (
                  serverUrl
                )}
              </div>
              <Button
                variant="outline"
                size="icon"
                onClick={handleCopy}
                disabled={!serverUrl || isLoading}
                className="shrink-0"
                title="Copy URL"
              >
                {isCopied ? (
                  <Check className="h-4 w-4 text-green-600" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={handleRestart}
                disabled={isLoading || isRestarting}
                className="shrink-0"
                title="Restart server"
              >
                {isRestarting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
              </Button>
              <ServerPortEditor onPortChanged={onServerRestart} />
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="whitespace-nowrap font-medium text-sm">Key:</span>
            <div className="flex flex-1 items-center gap-2">
              <div className="flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm sm:max-w-md">
                {mcpKey ? (
                  maskMcpKey(mcpKey)
                ) : (
                  <span className="text-muted-foreground">Loading...</span>
                )}
              </div>
              <Button
                variant="outline"
                size="icon"
                onClick={handleCopyKey}
                disabled={!mcpKey}
                className="shrink-0"
                title="Copy key"
              >
                {isKeyCopied ? (
                  <Check className="h-4 w-4 text-green-600" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
              <Button
                variant="outline"
                onClick={() => setConfirmNewKey(true)}
                disabled={!mcpKey || isMakingKey}
                className="shrink-0"
              >
                {isMakingKey && <Loader2 className="h-4 w-4 animate-spin" />}
                New key
              </Button>
            </div>
          </div>
          <p className="mt-2 text-muted-foreground text-xs">
            MCP clients send this key as{' '}
            <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>
            . The server accepts connections only from this computer.
          </p>
        </div>
      </div>

      <AlertDialog open={confirmNewKey} onOpenChange={setConfirmNewKey}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Create a new key?</AlertDialogTitle>
            <AlertDialogDescription>
              The current key stops working immediately, and Sumo's assistant
              restarts. Agents connected from this page receive the new key
              automatically. Update any agent you configured manually.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleNewKey()}>
              New key
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
