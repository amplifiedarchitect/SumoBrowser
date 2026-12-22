import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { ProviderType } from '@/lib/llm-providers/types'
import {
  fetchPlanModels,
  listsPlanModels,
} from '@/modules/llm-providers/plan-models'
import { useAgentServerUrl } from '@/modules/sumo/agent-server-url.hooks'
import {
  type ServerProviderKind,
  type UnreachableCode,
  useLlamaModels,
} from '../advanced-settings/llama-control.hooks'
import { getModelInfo, getModelsForProvider, type ModelInfo } from './models'

/** Sumo: local servers whose picker lists what the server reports (/v1/models). */
const SERVER_LISTED_PROVIDERS: ReadonlySet<ProviderType> = new Set([
  'llama-cpp',
  'strata',
  'sumo-run',
  'ollama',
  'lmstudio',
])

export function listsServerModels(providerType: ProviderType): boolean {
  return SERVER_LISTED_PROVIDERS.has(providerType)
}

/** The kind the agent server's /llama routes take, or undefined. */
export function serverProviderKind(
  providerType: ProviderType,
): ServerProviderKind | undefined {
  return listsServerModels(providerType)
    ? (providerType as ServerProviderKind)
    : undefined
}

/**
 * A saved model id the user's server no longer reports, or null. Only once the
 * server has answered with a non-empty list: an unreachable server proves
 * nothing about the saved model.
 */
export function goneServerModel(
  serverListed: boolean,
  models: readonly ModelInfo[],
  modelId: string | undefined,
): string | null {
  if (!serverListed || !modelId || models.length === 0) return null
  return models.some((model) => model.modelId === modelId) ? null : modelId
}

/** What the user's server said when asked for its models. */
export interface ServerAnswer {
  /** Still asking. */
  loading: boolean
  /** The server answered /v1/models (with any number of models). */
  answered: boolean
  /** Why it did not answer (shown in plain words), and the HTTP status. */
  unreachable?: { code: UnreachableCode; status?: number }
}

/** The provider's own list for the signed-in account, or undefined without one. */
function usePlanModels(providerType: ProviderType): ModelInfo[] | undefined {
  const { baseUrl: serverUrl } = useAgentServerUrl()
  const { data } = useQuery({
    queryKey: ['plan-models', providerType, serverUrl],
    enabled: listsPlanModels(providerType) && !!serverUrl,
    staleTime: 60_000,
    retry: false,
    queryFn: () => fetchPlanModels(serverUrl ?? '', providerType),
  })
  return useMemo(
    () =>
      data?.length
        ? data.map((model) => {
            const known = getModelInfo(providerType, model.id)
            return {
              ...known,
              modelId: model.id,
              contextLength: model.contextLength ?? known?.contextLength ?? 0,
              supportsImages: model.supportsImages ?? known?.supportsImages,
              supportsReasoning:
                known?.supportsReasoning ?? providerType === 'chatgpt-pro',
            }
          })
        : undefined,
    [data, providerType],
  )
}

/**
 * Sumo: the model list for the add-model picker. llama.cpp, Strata, Ollama
 * and LM Studio list what the user's own server reports, with each model's
 * load state and, when the server tells it, its context; every other provider
 * uses the catalogue, except ChatGPT and GitHub Copilot once signed in: they
 * list what the plan has. `serverListed` is true when the list came from the
 * server, so a saved model missing from it is gone. `typing` (the Base URL is
 * still being typed) counts as asking: the server is asked once typing pauses.
 */
export function useProviderModels(
  providerType: ProviderType,
  baseUrl: string | undefined,
  typing = false,
): { models: ModelInfo[]; serverListed: boolean; server: ServerAnswer } {
  const fromServer = listsServerModels(providerType)
  const serverModels = useLlamaModels(
    baseUrl || undefined,
    fromServer,
    serverProviderKind(providerType),
  )
  const planModels = usePlanModels(providerType)
  return useMemo(() => {
    if (!fromServer) {
      return {
        models: planModels ?? getModelsForProvider(providerType),
        serverListed: false,
        server: { loading: false, answered: false },
      }
    }
    const list = serverModels.data
    return {
      models: (list?.entries ?? []).map((entry) => ({
        modelId: entry.id,
        contextLength: entry.contextLength ?? 0,
        ...(entry.state ? { serverState: entry.state } : {}),
        ...(entry.supportsImages === undefined
          ? {}
          : { supportsImages: entry.supportsImages }),
      })),
      serverListed: serverModels.isSuccess && !list?.unreachable,
      server: {
        loading: typing || serverModels.isLoading,
        answered: !typing && serverModels.isSuccess && !list?.unreachable,
        ...(list?.unreachable
          ? { unreachable: list.unreachable }
          : serverModels.isError
            ? { unreachable: { code: 'other' as const } }
            : {}),
      },
    }
  }, [
    fromServer,
    planModels,
    typing,
    serverModels.data,
    serverModels.isSuccess,
    serverModels.isLoading,
    serverModels.isError,
    providerType,
  ])
}
