/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { TIMEOUTS } from '@sumo/shared/constants/timeouts'
import { EXTERNAL_URLS } from '@sumo/shared/constants/urls'
import type { PlanModel } from './plan-models'

interface ModelsAnswer {
  models?: {
    slug: string
    display_name?: string
    visibility?: string
    context_window?: number
  }[]
}

/** The models a signed-in ChatGPT account can use, in OpenAI's order. */
export async function listChatGptModels(
  accessToken: string,
): Promise<PlanModel[]> {
  const response = await fetch(`${EXTERNAL_URLS.OPENAI_API}/models`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUTS.OAUTH_MODELS),
  })
  if (!response.ok) {
    throw new Error(`OpenAI did not return a model list (${response.status})`)
  }
  const { models = [] } = (await response.json()) as ModelsAnswer
  return models
    .filter((model) => model.visibility === 'list')
    .map((model) => ({
      id: model.slug,
      name: model.display_name ?? model.slug,
      ...(model.context_window && { contextLength: model.context_window }),
    }))
}
