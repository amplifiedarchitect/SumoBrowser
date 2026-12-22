import type { ProviderType } from '@/lib/llm-providers/types'

/** A model the signed-in account can use, as its provider lists it. */
export interface PlanModel {
  id: string
  name: string
  contextLength?: number
  supportsImages?: boolean
}

/** Sign-ins whose provider says which models the account has. */
const PLAN_LISTED_PROVIDERS: ReadonlySet<ProviderType> = new Set([
  'chatgpt-pro',
  'github-copilot',
])

export function listsPlanModels(providerType: ProviderType): boolean {
  return PLAN_LISTED_PROVIDERS.has(providerType)
}

export async function fetchPlanModels(
  serverUrl: string,
  providerType: ProviderType,
): Promise<PlanModel[]> {
  const response = await fetch(`${serverUrl}/oauth/${providerType}/models`)
  if (!response.ok) throw new Error(`Server returned ${response.status}`)
  return ((await response.json()) as { models: PlanModel[] }).models
}

/** The usual model when the plan has it, else the first one listed. */
export function startingPlanModel(
  usual: string,
  listed: readonly PlanModel[],
): string {
  if (listed.length === 0 || listed.some((model) => model.id === usual)) {
    return usual
  }
  return listed[0].id
}
