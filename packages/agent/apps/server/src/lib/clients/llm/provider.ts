import { resolveProviderHeaders } from './headers'
/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * LLM provider creation - creates Vercel AI SDK language models.
 */

import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createAzure } from '@ai-sdk/azure'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import {
  EXTERNAL_URLS,
  LLAMA_CPP_DEFAULT_BASE_URL,
  STRATA_DEFAULT_BASE_URL,
  SUMO_RUN_DEFAULT_BASE_URL,
} from '@sumo/shared/constants/urls'
import { LLM_PROVIDERS } from '@sumo/shared/schemas/llm'
import type { LanguageModel } from 'ai'
import { createLlamaKeepAliveFetch } from '../../llama-keep-alive-fetch'
import { createOpenRouterCompatibleFetch } from '../../openrouter-fetch'
import { normalizeProviderBaseUrl } from '../../url-normalize'
import { createChatGptFetch } from '../oauth/chatgpt-fetch'
import { createCopilotFetch } from '../oauth/copilot-fetch'
import {
  createMockLanguageModel,
  shouldUseMockLLM,
} from './mock-language-model'
import { createSumoLinkModel } from './sumo-link-model'
import type { ResolvedLLMConfig } from './types'

type ProviderFactory = (config: ResolvedLLMConfig) => LanguageModel

// This is the SECOND provider pipeline in the repo (the first being
// `agent/provider-factory.ts`, used by chat). This one drives
// `/test-provider` and `/refine-prompt`. Any baseUrl-related fix must
// land in BOTH pipelines or the test button silently ignores what
// the chat path honors. See PR #1905 for the sibling change.
function createAnthropicModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.apiKey) throw new Error('Anthropic provider requires apiKey')
  return createAnthropic({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })(config.model)
}

function createOpenAIModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.apiKey) throw new Error('OpenAI provider requires apiKey')
  return createOpenAI({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })(config.model)
}

function createGoogleModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.apiKey) throw new Error('Google provider requires apiKey')
  return createGoogleGenerativeAI({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })(config.model)
}

function createOpenRouterModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.apiKey) throw new Error('OpenRouter provider requires apiKey')
  return createOpenRouter({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    extraBody: { reasoning: {} },
    fetch: createOpenRouterCompatibleFetch(),
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })(config.model)
}

function createAzureModel(config: ResolvedLLMConfig): LanguageModel {
  // baseUrl and resourceName are mutually exclusive per the
  // @ai-sdk/azure contract; the SDK ignores resourceName when
  // baseURL is set. Match provider-factory.ts's shape.
  if (!config.apiKey || (!config.resourceName && !config.baseUrl)) {
    throw new Error(
      'Azure provider requires apiKey and either resourceName or baseUrl',
    )
  }
  return createAzure({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    ...(config.resourceName && { resourceName: config.resourceName }),
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })(config.model)
}

function createOllamaModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.baseUrl) throw new Error('Ollama provider requires baseUrl')
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'ollama',
    baseURL: config.baseUrl,
    ...(config.apiKey && { apiKey: config.apiKey }),
  })(config.model)
}

function createLMStudioModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.baseUrl) throw new Error('LMStudio provider requires baseUrl')
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'lmstudio',
    baseURL: config.baseUrl,
    ...(config.apiKey && { apiKey: config.apiKey }),
  })(config.model)
}

function createLlamaCppModel(config: ResolvedLLMConfig): LanguageModel {
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'llama-cpp',
    baseURL: config.baseUrl?.trim() || LLAMA_CPP_DEFAULT_BASE_URL,
    fetch: createLlamaKeepAliveFetch(),
    ...(config.apiKey && { apiKey: config.apiKey }),
  })(config.model)
}

function strataModel(name: string, defaultBaseUrl: string) {
  return (config: ResolvedLLMConfig): LanguageModel =>
    createOpenAICompatible({
      ...(config.headers && { headers: config.headers }),
      name,
      baseURL: config.baseUrl?.trim() || defaultBaseUrl,
      ...(config.apiKey && { apiKey: config.apiKey }),
    })(config.model)
}

const createStrataModel = strataModel('strata', STRATA_DEFAULT_BASE_URL)
// SumoServe is our build of Strata: the same client, its own port.
const createSumoRunModel = strataModel('sumo-run', SUMO_RUN_DEFAULT_BASE_URL)

function createBedrockModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.accessKeyId || !config.secretAccessKey || !config.region) {
    throw new Error(
      'Bedrock provider requires accessKeyId, secretAccessKey, and region',
    )
  }
  return createAmazonBedrock({
    ...(config.headers && { headers: config.headers }),
    region: config.region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    sessionToken: config.sessionToken,
  })(config.model)
}

function createOpenAICompatibleModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.baseUrl)
    throw new Error('OpenAI-compatible provider requires baseUrl')
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'openai-compatible',
    baseURL: config.baseUrl,
    ...(config.apiKey && { apiKey: config.apiKey }),
  })(config.model)
}

function createMoonshotModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.baseUrl) throw new Error('Moonshot provider requires baseUrl')
  if (!config.apiKey) throw new Error('Moonshot provider requires apiKey')
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'moonshot',
    baseURL: config.baseUrl,
    apiKey: config.apiKey,
  })(config.model)
}

function createGitHubCopilotModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.apiKey)
    throw new Error('GitHub Copilot requires OAuth authentication')
  // Managed OAuth provider: user custom headers are deliberately not forwarded.
  return createOpenAICompatible({
    name: 'github-copilot',
    baseURL: EXTERNAL_URLS.GITHUB_COPILOT_API,
    apiKey: config.apiKey,
    fetch: createCopilotFetch() as typeof globalThis.fetch,
  })(config.model)
}

function createChatGPTProModel(config: ResolvedLLMConfig): LanguageModel {
  if (!config.apiKey) throw new Error('ChatGPT requires OAuth authentication')
  // Managed OAuth provider: user custom headers are deliberately not forwarded.
  return createOpenAI({
    apiKey: config.apiKey,
    fetch: createChatGptFetch() as typeof globalThis.fetch,
  }).responses(config.model)
}

const PROVIDER_FACTORIES: Record<string, ProviderFactory> = {
  [LLM_PROVIDERS.ANTHROPIC]: createAnthropicModel,
  [LLM_PROVIDERS.OPENAI]: createOpenAIModel,
  [LLM_PROVIDERS.GOOGLE]: createGoogleModel,
  [LLM_PROVIDERS.OPENROUTER]: createOpenRouterModel,
  [LLM_PROVIDERS.AZURE]: createAzureModel,
  [LLM_PROVIDERS.OLLAMA]: createOllamaModel,
  [LLM_PROVIDERS.LMSTUDIO]: createLMStudioModel,
  [LLM_PROVIDERS.LLAMA_CPP]: createLlamaCppModel,
  [LLM_PROVIDERS.STRATA]: createStrataModel,
  [LLM_PROVIDERS.SUMO_RUN]: createSumoRunModel,
  [LLM_PROVIDERS.SUMO_LINK]: createSumoLinkModel,
  [LLM_PROVIDERS.BEDROCK]: createBedrockModel,
  [LLM_PROVIDERS.OPENAI_COMPATIBLE]: createOpenAICompatibleModel,
  [LLM_PROVIDERS.MOONSHOT]: createMoonshotModel,
  [LLM_PROVIDERS.CHATGPT_PRO]: createChatGPTProModel,
  [LLM_PROVIDERS.GITHUB_COPILOT]: createGitHubCopilotModel,
}

export function createLLMProvider(config: ResolvedLLMConfig): LanguageModel {
  if (shouldUseMockLLM()) {
    return createMockLanguageModel()
  }
  const factory = PROVIDER_FACTORIES[config.provider]
  if (!factory) throw new Error(`Unknown provider: ${config.provider}`)
  return factory({
    ...config,
    ...(config.baseUrl && {
      baseUrl: normalizeProviderBaseUrl(config.baseUrl),
    }),
    headers: resolveProviderHeaders(config.headers),
  })
}
