import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useAgentServerUrl } from '@/modules/sumo/agent-server-url.hooks'

/** What the agent server's /llama/status proxy returns. */
export interface LlamaStatus {
  supported: boolean
  reason?: string
  loaded_model?: string | null
  unload_eligible_in_s?: number | null
}

interface LlamaUnloadResult {
  unloaded: boolean
  method?: string
  reason?: string
}

const LLAMA_QUERY_KEYS = {
  status: (baseUrl: string | undefined) =>
    ['llama-status', baseUrl ?? 'default'] as const,
  models: (baseUrl: string | undefined) =>
    ['llama-models', baseUrl ?? 'default'] as const,
}

/** One model as the server's /v1/models tells it (agent server /llama/models). */
export interface LlamaModelEntry {
  id: string
  /** 'loaded' / 'unloaded' / 'loading' / 'sleeping', when the server says. */
  state?: string
  /** Tokens one request can use, when the server says without loading. */
  contextLength?: number
  /** Whether the model reads pictures, when the server says (SumoServe, Strata). */
  supportsImages?: boolean
}

/** Why a server did not answer (agent server routes/llama.ts `unreachable`). */
export type UnreachableCode = 'refused' | 'timeout' | 'http' | 'other'

/** The model list, and why it is empty when nothing answered. */
export interface LlamaModelList {
  entries: LlamaModelEntry[]
  /** Set when the server did not answer: why, and the HTTP status for 'http'. */
  unreachable?: { code: UnreachableCode; status?: number }
}

/** Which kind of server answered (agent server /llama/discover). */
export type LocalServerKind =
  | 'llama-cpp'
  | 'strata'
  | 'sumo-run'
  | 'ollama'
  | 'lmstudio'

/** A local server that answered /v1/models (agent server /llama/discover). */
export interface DiscoveredLlamaServer {
  baseUrl: string
  models: number
  kind?: LocalServerKind
}

/** The provider types whose server Sumo asks for models and context. */
export type ServerProviderKind =
  | 'llama-cpp'
  | 'strata'
  | 'sumo-run'
  | 'ollama'
  | 'lmstudio'

/**
 * `value` once it has stayed the same for `ms`: a Base URL being typed is
 * asked about once typing pauses, not once per keystroke.
 */
export function useSettledValue<T>(value: T, ms = 500): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** Asks /llama/<route> with the base URL and the provider's kind. */
function serverQuery(
  baseUrl: string | undefined,
  kind: ServerProviderKind | undefined,
  extra: Record<string, string> = {},
): string {
  const params = new URLSearchParams(extra)
  if (baseUrl) params.set('baseUrl', baseUrl)
  if (kind) params.set('kind', kind)
  const query = params.toString()
  return query ? `?${query}` : ''
}

/** Models the user's local server reports (llama.cpp, Strata, Ollama, LM Studio). */
export function useLlamaModels(
  baseUrl: string | undefined,
  enabled: boolean,
  kind?: ServerProviderKind,
) {
  const { baseUrl: serverUrl } = useAgentServerUrl()
  return useQuery({
    queryKey: [...LLAMA_QUERY_KEYS.models(baseUrl), kind, serverUrl],
    enabled: enabled && !!serverUrl,
    staleTime: 30_000,
    queryFn: async (): Promise<LlamaModelList> => {
      const response = await fetch(
        `${serverUrl}/llama/models${serverQuery(baseUrl, kind)}`,
      )
      const result = (await response.json()) as {
        models?: string[]
        entries?: LlamaModelEntry[]
        reason?: string
        reasonCode?: UnreachableCode
        status?: number
      }
      const entries =
        result.entries ?? (result.models ?? []).map((id) => ({ id }))
      if (!result.reason) return { entries }
      return {
        entries,
        unreachable: {
          code: result.reasonCode ?? 'other',
          ...(result.status ? { status: result.status } : {}),
        },
      }
    },
  })
}

/**
 * Tokens of context the server holds for one request of `model`, or null
 * while unknown (a model manager that reports nothing until the model loads).
 */
export function useLlamaContext(
  baseUrl: string | undefined,
  model: string | undefined,
  enabled: boolean,
  kind?: ServerProviderKind,
) {
  const { baseUrl: serverUrl } = useAgentServerUrl()
  return useQuery({
    queryKey: ['llama-context', baseUrl ?? 'default', model, kind, serverUrl],
    enabled: enabled && !!serverUrl && !!model,
    staleTime: 30_000,
    queryFn: async (): Promise<number | null> => {
      const response = await fetch(
        `${serverUrl}/llama/context${serverQuery(baseUrl, kind, { model: model ?? '' })}`,
      )
      const result = (await response.json()) as { contextLength?: unknown }
      return typeof result.contextLength === 'number' &&
        result.contextLength > 0
        ? result.contextLength
        : null
    },
  })
}

/**
 * Asks the agent server which usual local ports answer /v1/models. Only on
 * the user's click (Find server): Sumo probes no port by itself.
 */
export function useDiscoverLlama() {
  const { baseUrl: serverUrl } = useAgentServerUrl()
  return useMutation({
    mutationFn: async (): Promise<{
      servers: DiscoveredLlamaServer[]
      ports: number[]
    }> => {
      if (!serverUrl) throw new Error('Agent server is not ready')
      const response = await fetch(`${serverUrl}/llama/discover`)
      const result = (await response.json()) as {
        servers?: DiscoveredLlamaServer[]
        ports?: number[]
      }
      return { servers: result.servers ?? [], ports: result.ports ?? [] }
    },
  })
}

/** Load state of the local llama runtime behind the llama.cpp provider. */
export function useLlamaStatus(baseUrl: string | undefined) {
  const { baseUrl: serverUrl } = useAgentServerUrl()
  return useQuery({
    queryKey: [...LLAMA_QUERY_KEYS.status(baseUrl), serverUrl],
    enabled: !!serverUrl,
    queryFn: async (): Promise<LlamaStatus> => {
      const query = baseUrl ? `?baseUrl=${encodeURIComponent(baseUrl)}` : ''
      const response = await fetch(`${serverUrl}/llama/status${query}`)
      return (await response.json()) as LlamaStatus
    },
  })
}

/** Frees the GPU now instead of waiting out the idle timer. */
export function useUnloadLlama(
  baseUrl: string | undefined,
  model: string | undefined,
) {
  const { baseUrl: serverUrl } = useAgentServerUrl()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (): Promise<LlamaUnloadResult> => {
      if (!serverUrl) throw new Error('Agent server is not ready')
      const response = await fetch(`${serverUrl}/llama/unload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl, model }),
      })
      const result = (await response.json()) as LlamaUnloadResult
      if (!result.unloaded) throw new Error(result.reason ?? 'Unload failed')
      return result
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: LLAMA_QUERY_KEYS.status(baseUrl),
      }),
  })
}
