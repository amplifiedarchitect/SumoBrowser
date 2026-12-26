import {
  LLAMA_CPP_DEFAULT_BASE_URL,
  STRATA_DEFAULT_BASE_URL,
  SUMO_RUN_DEFAULT_BASE_URL,
} from '@sumo/shared/constants/urls'
import { getModelsDevProvider } from './models-dev'
import { CHATGPT_PROVIDER_DISPLAY_NAME } from './provider-display-names'
import type { ProviderType } from './types'

/**
 * Provider template for quick setup
 * @public
 */
export interface ProviderTemplate {
  id: ProviderType
  name: string
  defaultBaseUrl: string
  defaultModelId: string
  supportsImages: boolean
  contextWindow: number
  setupGuideUrl?: string
  apiKeyUrl?: string
}

function enrichTemplate(
  providerId: ProviderType,
  overrides: {
    defaultModelId: string
    defaultBaseUrl?: string
    apiKeyUrl?: string
    setupGuideUrl?: string
  },
): ProviderTemplate {
  const provider = getModelsDevProvider(providerId)
  const model = provider?.models.find((m) => m.id === overrides.defaultModelId)

  return {
    id: providerId,
    name: provider?.name ?? providerId,
    defaultBaseUrl: overrides.defaultBaseUrl ?? provider?.api ?? '',
    defaultModelId: overrides.defaultModelId,
    supportsImages: model?.supportsImages ?? true,
    contextWindow: model?.contextWindow ?? 128000,
    ...(overrides.apiKeyUrl && { apiKeyUrl: overrides.apiKeyUrl }),
    ...(overrides.setupGuideUrl && { setupGuideUrl: overrides.setupGuideUrl }),
  }
}

/**
 * Available provider templates for quick setup
 * @public
 */
export const providerTemplates: ProviderTemplate[] = [
  {
    id: 'chatgpt-pro',
    name: CHATGPT_PROVIDER_DISPLAY_NAME,
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModelId: 'gpt-5.5',
    supportsImages: true,
    contextWindow: 1050000,
  },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    defaultBaseUrl: 'https://api.githubcopilot.com',
    defaultModelId: 'gpt-5-mini',
    supportsImages: true,
    contextWindow: 128000,
  },
  {
    id: 'moonshot',
    name: 'Moonshot AI',
    defaultBaseUrl: 'https://api.moonshot.ai/v1',
    defaultModelId: 'kimi-k2.5',
    supportsImages: true,
    contextWindow: 200000,
    apiKeyUrl: 'https://platform.moonshot.ai/console/api-keys',
    setupGuideUrl: 'https://platform.moonshot.ai/console/api-keys',
  },
  enrichTemplate('openai', {
    defaultModelId: 'gpt-5',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
  }),
  {
    id: 'openai-compatible',
    name: 'OpenAI Compatible',
    defaultBaseUrl: '',
    defaultModelId: '',
    supportsImages: true,
    contextWindow: 128000,
  },
  enrichTemplate('anthropic', {
    defaultModelId: 'claude-sonnet-4-6',
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
  }),
  enrichTemplate('google', {
    defaultModelId: 'gemini-2.5-flash',
    apiKeyUrl: 'https://aistudio.google.com/app/apikey',
  }),
  {
    id: 'llama-cpp',
    name: 'llama.cpp',
    defaultBaseUrl: LLAMA_CPP_DEFAULT_BASE_URL,
    defaultModelId: '',
    supportsImages: true,
    contextWindow: 131072,
  },
  {
    // Sumo: SumoServe, our MoE inference server built from Strata
    // (OpenAI-compatible, keyless by default, port 8790). The model is
    // whatever it has loaded: the picker reads its /v1/models. Every field
    // stays editable.
    id: 'sumo-run',
    name: 'SumoServe',
    defaultBaseUrl: SUMO_RUN_DEFAULT_BASE_URL,
    defaultModelId: '',
    supportsImages: true, // every model SumoServe or Strata runs reads pictures
    contextWindow: 131072,
  },
  {
    // Sumo: Strata, the MoE inference server SumoServe is built from (the same
    // API, port 8080 through its launcher). Kept for anyone running Strata
    // itself; a provider saved as 'strata' stays Strata.
    id: 'strata',
    name: 'Strata',
    defaultBaseUrl: STRATA_DEFAULT_BASE_URL,
    defaultModelId: '',
    supportsImages: true, // every model SumoServe or Strata runs reads pictures
    contextWindow: 131072,
  },
  {
    id: 'ollama',
    name: 'Ollama',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultModelId: 'llama3.2',
    supportsImages: false,
    contextWindow: 128000,
  },
  enrichTemplate('openrouter', {
    defaultModelId: 'anthropic/claude-sonnet-4.5',
    apiKeyUrl: 'https://openrouter.ai/keys',
  }),
  enrichTemplate('lmstudio', {
    defaultModelId: 'openai/gpt-oss-20b',
    defaultBaseUrl: 'http://127.0.0.1:1234/v1',
  }),
  enrichTemplate('azure', {
    defaultModelId: '',
    apiKeyUrl:
      'https://portal.azure.com/#view/Microsoft_Azure_ProjectOxford/CognitiveServicesHub/~/OpenAI',
  }),
  enrichTemplate('bedrock', {
    defaultModelId: 'anthropic.claude-sonnet-4-6',
    setupGuideUrl:
      'https://docs.aws.amazon.com/bedrock/latest/userguide/getting-started.html',
  }),
]

/**
 * Provider type options for select dropdowns
 * @public
 */
export const providerTypeOptions: { value: ProviderType; label: string }[] = [
  { value: 'chatgpt-pro', label: CHATGPT_PROVIDER_DISPLAY_NAME },
  { value: 'github-copilot', label: 'GitHub Copilot' },
  { value: 'moonshot', label: 'Moonshot AI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'openai-compatible', label: 'OpenAI Compatible' },
  { value: 'google', label: 'Gemini' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'azure', label: 'Azure' },
  { value: 'ollama', label: 'Ollama' },
  { value: 'lmstudio', label: 'LM Studio' },
  { value: 'llama-cpp', label: 'llama.cpp' },
  { value: 'sumo-run', label: 'SumoServe' },
  { value: 'strata', label: 'Strata' },
  { value: 'bedrock', label: 'AWS Bedrock' },
]

/**
 * Get provider template by type
 * @public
 */
export const getProviderTemplate = (
  type: ProviderType,
): ProviderTemplate | undefined => {
  return providerTemplates.find((t) => t.id === type)
}

/**
 * Local servers that need no API key, so neither the Test button nor the form
 * may require one. Sumo: llama.cpp, SumoServe and Strata join Ollama and LM
 * Studio here.
 */
const KEYLESS_PROVIDERS: ReadonlySet<ProviderType> = new Set([
  'ollama',
  'lmstudio',
  'llama-cpp',
  'strata',
  'sumo-run',
  'sumo-link',
])

export function isKeylessProvider(type: ProviderType): boolean {
  return KEYLESS_PROVIDERS.has(type)
}

/**
 * Default base URLs for each provider type
 * Auto-fills when user selects a provider type
 */
const DEFAULT_BASE_URLS: Record<ProviderType, string> = {
  'chatgpt-pro': 'https://api.openai.com/v1',
  'github-copilot': 'https://api.githubcopilot.com',
  moonshot: 'https://api.moonshot.ai/v1',
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  'openai-compatible': '',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  openrouter: 'https://openrouter.ai/api/v1',
  azure: '',
  ollama: 'http://127.0.0.1:11434/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  'llama-cpp': LLAMA_CPP_DEFAULT_BASE_URL,
  strata: STRATA_DEFAULT_BASE_URL,
  'sumo-run': SUMO_RUN_DEFAULT_BASE_URL,
  'sumo-link': '', // the link's own address, set as this computer links
  bedrock: '',
}

/**
 * Get default base URL for a provider type
 * @public
 */
/**
 * Whether a stored type string is one this build understands.
 *
 * Keyed off DEFAULT_BASE_URLS because it is a `Record<ProviderType, string>`,
 * so the compiler keeps it exhaustive as the union changes. Used to filter
 * rows written by a newer build after a downgrade: icons, templates and base
 * URLs are all keyed by this union, so an unknown type would read as
 * undefined through every one of them.
 */
export function isProviderType(value: string): value is ProviderType {
  return Object.hasOwn(DEFAULT_BASE_URLS, value)
}

export const getDefaultBaseUrlForProviders = (type: ProviderType): string => {
  return DEFAULT_BASE_URLS[type] || ''
}
