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
import { resolveProviderHeaders } from '../lib/clients/llm/headers'
import {
  createMockLanguageModel,
  shouldUseMockLLM,
} from '../lib/clients/llm/mock-language-model'
import { createSumoLinkModel } from '../lib/clients/llm/sumo-link-model'
import { createChatGptFetch } from '../lib/clients/oauth/chatgpt-fetch'
import { createCopilotFetch } from '../lib/clients/oauth/copilot-fetch'
import { createLlamaKeepAliveFetch } from '../lib/llama-keep-alive-fetch'
import { createOpenRouterCompatibleFetch } from '../lib/openrouter-fetch'
import { normalizeProviderBaseUrl } from '../lib/url-normalize'
import type { ResolvedAgentConfig } from './types'

type ProviderFactory = (
  config: ResolvedAgentConfig,
) => (modelId: string) => unknown

function createAnthropicFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.apiKey) throw new Error('Anthropic provider requires apiKey')
  return createAnthropic({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })
}

// The SDK defaults to the Responses API; many OpenAI-shape proxies
// only speak Chat Completions. The `NewProviderDialog` shows a hint
// on the OpenAI Base URL field pointing users at the "OpenAI
// Compatible" provider template for that case, so a proxy that fails
// here has a documented next step. Users who point at a Responses-
// compatible custom endpoint get the direct-forward behavior they
// asked for.
function createOpenAIFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.apiKey) throw new Error('OpenAI provider requires apiKey')
  return createOpenAI({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })
}

function createGoogleFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.apiKey) throw new Error('Google provider requires apiKey')
  return createGoogleGenerativeAI({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })
}

function createOpenRouterFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.apiKey) throw new Error('OpenRouter provider requires apiKey')
  return createOpenRouter({
    ...(config.headers && { headers: config.headers }),
    apiKey: config.apiKey,
    extraBody: { reasoning: {} },
    fetch: createOpenRouterCompatibleFetch(),
    ...(config.baseUrl && { baseURL: config.baseUrl }),
  })
}

function createAzureFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  // baseUrl and resourceName are mutually exclusive per the
  // @ai-sdk/azure contract; the SDK ignores resourceName when
  // baseURL is set. Accept either so users of custom Azure OpenAI
  // gateways can point at a full URL directly. The UI copy already
  // says "Overrides resource name if set".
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
  })
}

function createLMStudioFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.baseUrl) throw new Error('LMStudio provider requires baseUrl')
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'lmstudio',
    // Sumo: llama-server and other local servers send token usage only
    // when asked; the live context line reads it at every step.
    includeUsage: true,
    baseURL: config.baseUrl,
    ...(config.apiKey && { apiKey: config.apiKey }),
  })
}

function createOllamaFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.baseUrl) throw new Error('Ollama provider requires baseUrl')
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'ollama',
    includeUsage: true,
    baseURL: config.baseUrl,
    ...(config.apiKey && { apiKey: config.apiKey }),
  })
}

// Sumo: llama.cpp's llama-server is OpenAI-compatible and keyless; a blank
// base URL means a local llama-server on its stock port.
function createLlamaCppFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'llama-cpp',
    includeUsage: true,
    baseURL: config.baseUrl?.trim() || LLAMA_CPP_DEFAULT_BASE_URL,
    fetch: createLlamaKeepAliveFetch(
      config.llamaKeepAlive,
      config.llamaIdleMinutes,
    ),
    ...(config.apiKey && { apiKey: config.apiKey }),
  })
}

// Sumo: Strata (and SumoServe, our build of it) serves an OpenAI-compatible /v1
// and is keyless by default. It unloads on its own idle timer (--idle-unload),
// so no keep-alive fields are sent.
function strataFactory(name: string, defaultBaseUrl: string) {
  return (config: ResolvedAgentConfig): ((modelId: string) => unknown) =>
    createOpenAICompatible({
      ...(config.headers && { headers: config.headers }),
      name,
      includeUsage: true,
      baseURL: config.baseUrl?.trim() || defaultBaseUrl,
      ...(config.apiKey && { apiKey: config.apiKey }),
    })
}

const createStrataFactory = strataFactory('strata', STRATA_DEFAULT_BASE_URL)
const createSumoRunFactory = strataFactory(
  'sumo-run',
  SUMO_RUN_DEFAULT_BASE_URL,
)

function createBedrockFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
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
  })
}

function createOpenAICompatibleFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.baseUrl)
    throw new Error('OpenAI-compatible provider requires baseUrl')
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'openai-compatible',
    baseURL: config.baseUrl,
    ...(config.apiKey && { apiKey: config.apiKey }),
  })
}

function createMoonshotFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.baseUrl) throw new Error('Moonshot provider requires baseUrl')
  if (!config.apiKey) throw new Error('Moonshot provider requires apiKey')
  return createOpenAICompatible({
    ...(config.headers && { headers: config.headers }),
    name: 'moonshot',
    baseURL: config.baseUrl,
    apiKey: config.apiKey,
  })
}

function createGitHubCopilotFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.apiKey)
    throw new Error('GitHub Copilot requires OAuth authentication')
  // Managed OAuth provider: user custom headers are deliberately not forwarded.
  return createOpenAICompatible({
    name: 'github-copilot',
    baseURL: EXTERNAL_URLS.GITHUB_COPILOT_API,
    apiKey: config.apiKey,
    fetch: createCopilotFetch() as typeof globalThis.fetch,
  })
}

function createChatGPTProFactory(
  config: ResolvedAgentConfig,
): (modelId: string) => unknown {
  if (!config.apiKey) throw new Error('ChatGPT requires OAuth authentication')
  // Managed OAuth provider: user custom headers are deliberately not forwarded.
  return createOpenAI({
    apiKey: config.apiKey,
    fetch: createChatGptFetch() as typeof globalThis.fetch,
  }).responses
}

const PROVIDER_FACTORIES: Record<string, ProviderFactory> = {
  [LLM_PROVIDERS.ANTHROPIC]: createAnthropicFactory,
  [LLM_PROVIDERS.OPENAI]: createOpenAIFactory,
  [LLM_PROVIDERS.GOOGLE]: createGoogleFactory,
  [LLM_PROVIDERS.OPENROUTER]: createOpenRouterFactory,
  [LLM_PROVIDERS.AZURE]: createAzureFactory,
  [LLM_PROVIDERS.LMSTUDIO]: createLMStudioFactory,
  [LLM_PROVIDERS.OLLAMA]: createOllamaFactory,
  [LLM_PROVIDERS.LLAMA_CPP]: createLlamaCppFactory,
  [LLM_PROVIDERS.STRATA]: createStrataFactory,
  [LLM_PROVIDERS.SUMO_RUN]: createSumoRunFactory,
  [LLM_PROVIDERS.SUMO_LINK]: (config) => (model) =>
    createSumoLinkModel({ baseUrl: config.baseUrl, model }),
  [LLM_PROVIDERS.BEDROCK]: createBedrockFactory,
  [LLM_PROVIDERS.OPENAI_COMPATIBLE]: createOpenAICompatibleFactory,
  [LLM_PROVIDERS.MOONSHOT]: createMoonshotFactory,
  [LLM_PROVIDERS.CHATGPT_PRO]: createChatGPTProFactory,
  [LLM_PROVIDERS.GITHUB_COPILOT]: createGitHubCopilotFactory,
}

// Providers whose assistant messages are serialized by @ai-sdk/openai-compatible,
// which re-emits a reasoning part as the non-standard `reasoning_content` request
// field. Keep this in sync with the factories above that call
// createOpenAICompatible. OpenRouter is deliberately excluded: it uses its own
// provider, and the native Anthropic/OpenAI/Google/Azure/Bedrock providers carry
// signed or encrypted reasoning that must be replayed, not stripped.
const OPENAI_COMPATIBLE_SERIALIZER_PROVIDERS: ReadonlySet<string> = new Set([
  LLM_PROVIDERS.OPENAI_COMPATIBLE,
  LLM_PROVIDERS.LMSTUDIO,
  LLM_PROVIDERS.OLLAMA,
  LLM_PROVIDERS.LLAMA_CPP,
  LLM_PROVIDERS.STRATA,
  LLM_PROVIDERS.SUMO_RUN,
  LLM_PROVIDERS.MOONSHOT,
  LLM_PROVIDERS.GITHUB_COPILOT,
])

/**
 * Whether this provider serializes assistant reasoning as a top-level
 * `reasoning_content` request field. Strict OpenAI-compatible gateways reject a
 * replayed `reasoning_content`, so the agent loop strips reasoning from replayed
 * history for these providers.
 */
export function serializesReasoningContent(provider: string): boolean {
  return OPENAI_COMPATIBLE_SERIALIZER_PROVIDERS.has(provider)
}

export interface LanguageModelWithCleanup {
  model: LanguageModel
}

export async function createLanguageModel(
  config: ResolvedAgentConfig,
): Promise<LanguageModelWithCleanup> {
  if (shouldUseMockLLM()) {
    return { model: createMockLanguageModel() }
  }
  const provider = config.provider as string
  const factory = PROVIDER_FACTORIES[provider]
  if (!factory) throw new Error(`Unknown provider: ${provider}`)
  return {
    model: factory({
      ...config,
      ...(config.baseUrl && {
        baseUrl: normalizeProviderBaseUrl(config.baseUrl),
      }),
      headers: resolveProviderHeaders(config.headers, config.conversationId),
    })(config.model) as LanguageModel,
  }
}
