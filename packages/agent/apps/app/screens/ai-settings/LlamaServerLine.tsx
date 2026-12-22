import { Loader2, Search } from 'lucide-react'
import type { FC } from 'react'
import { Button } from '@/components/ui/button'
import {
  type LocalServerKind,
  useDiscoverLlama,
} from '../advanced-settings/llama-control.hooks'
import {
  foundServersText,
  LLAMA_DISCOVER_DEFAULT_PORTS,
  serverFitsProvider,
  serverHost,
  serverKindName,
  serverStatusText,
  sortFoundServers,
} from './llama-server-line.helpers'
import type { ServerAnswer } from './provider-models.hooks'

/** SumoServe's and Strata's setup: the providers that list only their own. */
function isStrataProvider(providerType: string): boolean {
  return providerType === 'sumo-run' || providerType === 'strata'
}

/**
 * A found server this provider takes. SumoServe's and Strata's setup take only
 * a server whose /health says sumo-run or strata (the same API), and show no
 * other; the rest keep their own kind.
 */
function fits(
  kind: LocalServerKind | undefined,
  providerType: string,
): boolean {
  if (isStrataProvider(providerType))
    return kind === 'sumo-run' || kind === 'strata'
  return serverFitsProvider(kind, providerType)
}

interface LlamaServerLineProps {
  /** llama-cpp, strata, ollama or lmstudio: a found server of its kind fits. */
  providerType: string
  baseUrl: string | undefined
  server: ServerAnswer
  modelCount: number
  onPick: (baseUrl: string) => void
}

/**
 * Sumo: under Base URL for llama.cpp, Strata, Ollama and LM Studio. Says
 * whether the URL answers and how many models it has, and, on the user's
 * click only, finds a local server on the usual ports so nobody has to know
 * which one theirs uses. Each found server says its kind; one that fits the
 * provider fills Base URL by itself.
 */
export const LlamaServerLine: FC<LlamaServerLineProps> = ({
  providerType,
  baseUrl,
  server,
  modelCount,
  onPick,
}) => {
  const discover = useDiscoverLlama()
  const strataOnly = isStrataProvider(providerType)
  const found = sortFoundServers(
    discover.data?.servers ?? [],
    providerType,
  ).filter((s) => !strataOnly || fits(s.kind, providerType))
  const status = serverStatusText(baseUrl, server, modelCount)
  const fittingCount = found.filter((s) => fits(s.kind, providerType)).length
  const pickText = foundServersText(found.length, fittingCount, providerType)

  const findServer = () => {
    discover.mutate(undefined, {
      onSuccess: ({ servers }) => {
        const fitting = servers.filter((s) => fits(s.kind, providerType))
        if (fitting.length === 1 && fitting[0]) onPick(fitting[0].baseUrl)
      },
    })
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p
          className={
            server.answered || server.loading
              ? 'text-muted-foreground text-sm'
              : 'text-destructive text-sm'
          }
        >
          {status}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={findServer}
          disabled={discover.isPending}
        >
          {discover.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Search className="h-3 w-3" />
          )}
          Find server
        </Button>
      </div>
      {discover.isSuccess && found.length === 0 && (
        <p className="text-muted-foreground text-sm">
          {strataOnly
            ? 'No SumoServe or Strata server found'
            : 'No server found'}{' '}
          on ports{' '}
          {(discover.data.ports.length > 0
            ? discover.data.ports
            : LLAMA_DISCOVER_DEFAULT_PORTS
          ).join(', ')}
          . Start your server, or enter its address above.
        </p>
      )}
      {discover.isSuccess && pickText && (
        <div className="space-y-1">
          <p className="text-muted-foreground text-sm">{pickText}</p>
          <div className="flex flex-wrap gap-2">
            {found.map((hit) => (
              <Button
                key={hit.baseUrl}
                type="button"
                variant={hit.baseUrl === baseUrl ? 'default' : 'outline'}
                size="sm"
                onClick={() => onPick(hit.baseUrl)}
              >
                {serverHost(hit.baseUrl)} · {serverKindName(hit.kind)} ·{' '}
                {hit.models === 1 ? '1 model' : `${hit.models} models`}
              </Button>
            ))}
          </div>
        </div>
      )}
      {discover.isError && (
        <p className="text-destructive text-sm">
          Search failed: {discover.error.message}
        </p>
      )}
    </div>
  )
}
