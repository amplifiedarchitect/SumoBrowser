/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { listChatGptModels } from './chatgpt-models'
import { listCopilotModels } from './copilot-models'

/** A model a signed-in account can use, as the provider lists it. */
export interface PlanModel {
  id: string
  name: string
  contextLength?: number
  supportsImages?: boolean
}

/** The sign-ins whose provider says which models the account has. */
export const PLAN_MODEL_LISTS: Record<
  string,
  ((accessToken: string) => Promise<PlanModel[]>) | undefined
> = {
  'chatgpt-pro': listChatGptModels,
  'github-copilot': listCopilotModels,
}
