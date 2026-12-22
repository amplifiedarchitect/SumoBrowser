/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { TIMEOUTS } from '@sumo/shared/constants/timeouts'
import { EXTERNAL_URLS } from '@sumo/shared/constants/urls'
import type { PlanModel } from './plan-models'

/** The endpoint Sumo speaks to Copilot; some paid models have only others. */
const CHAT_ENDPOINT = '/chat/completions'

/** Which one a new sign-in starts with, when the account has it. */
const START_WITH = ['gpt-5-mini', 'gpt-4o']

interface ListedModel {
  id: string
  name?: string
  supported_endpoints?: string[]
  model_picker_enabled?: boolean
  policy?: { state?: string }
  capabilities?: {
    limits?: { max_prompt_tokens?: number }
    supports?: { tool_calls?: boolean; vision?: boolean }
  }
}

/** The models a signed-in Copilot account can use, the one to start with first. */
export async function listCopilotModels(
  accessToken: string,
): Promise<PlanModel[]> {
  const response = await fetch(`${EXTERNAL_URLS.GITHUB_COPILOT_API}/models`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUTS.OAUTH_MODELS),
  })
  if (!response.ok) {
    throw new Error(`GitHub did not return a model list (${response.status})`)
  }
  const { data = [] } = (await response.json()) as { data?: ListedModel[] }
  const ids = new Set(data.map((model) => model.id))
  const usable = data.filter(
    (model) =>
      model.capabilities?.supports?.tool_calls &&
      model.policy?.state !== 'disabled' &&
      (!model.supported_endpoints?.length ||
        model.supported_endpoints.includes(CHAT_ENDPOINT)) &&
      !isDatedCopy(model.id, ids),
  )
  // GitHub marks the ones meant for people to pick; for a Free account, none.
  const picked = usable.filter((model) => model.model_picker_enabled)
  return (picked.length > 0 ? picked : usable)
    .sort((a, b) => startRank(a.id) - startRank(b.id))
    .map((model) => {
      const context = model.capabilities?.limits?.max_prompt_tokens
      return {
        id: model.id,
        name: model.name ?? model.id,
        supportsImages: model.capabilities?.supports?.vision === true,
        ...(context && { contextLength: context }),
      }
    })
}

/** gpt-4o-2024-11-20 or gpt-3.5-turbo-0613, beside the same model without the date. */
function isDatedCopy(id: string, ids: ReadonlySet<string>): boolean {
  const base = id.replace(/-(\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$/, '')
  return base !== id && ids.has(base)
}

function startRank(id: string): number {
  const rank = START_WITH.indexOf(id)
  return rank === -1 ? START_WITH.length : rank
}
