import type {
  DiscoveredLlamaServer,
  LocalServerKind,
  UnreachableCode,
} from '../advanced-settings/llama-control.hooks'
import type { ServerAnswer } from './provider-models.hooks'

/** The ports the agent server's /llama/discover tries, for the "none" text. */
export const LLAMA_DISCOVER_DEFAULT_PORTS = [
  8080, 8090, 8091, 8095, 8000, 5000, 1234, 11434,
]

const KIND_NAMES: Record<LocalServerKind, string> = {
  'llama-cpp': 'llama.cpp',
  strata: 'Strata',
  'sumo-run': 'SumoServe',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
}

/** The name a found server shows beside its address. */
export function serverKindName(kind: LocalServerKind | undefined): string {
  return kind ? KIND_NAMES[kind] : 'llama.cpp'
}

/**
 * Whether a found server fits the provider being added: SumoServe, Strata,
 * Ollama and LM Studio take their own kind (SumoServe and Strata say so at
 * /health); llama.cpp any other OpenAI-style server. A llama server never
 * fills a SumoServe or Strata provider.
 */
export function serverFitsProvider(
  kind: LocalServerKind | undefined,
  providerType: string,
): boolean {
  if (
    providerType === 'strata' ||
    providerType === 'sumo-run' ||
    providerType === 'ollama' ||
    providerType === 'lmstudio'
  ) {
    return kind === providerType
  }
  return kind === undefined || kind === 'llama-cpp'
}

/**
 * The line over the found servers' buttons, or null when there is nothing to
 * pick: none found, or exactly one that fits (it fills Base URL by itself).
 */
export function foundServersText(
  found: number,
  fitting: number,
  providerType: string,
): string | null {
  if (found === 0 || (found === 1 && fitting === 1)) return null
  if (fitting === 0) {
    const kind =
      providerType === 'strata' ||
      providerType === 'sumo-run' ||
      providerType === 'ollama' ||
      providerType === 'lmstudio'
        ? serverKindName(providerType)
        : 'llama.cpp'
    return found === 1
      ? `No ${kind} server found. Another server is available:`
      : `No ${kind} server found. Other servers are available:`
  }
  return `${found} servers found. Select one:`
}

/** Found servers, the ones that fit the provider first (order kept within). */
export function sortFoundServers(
  found: readonly DiscoveredLlamaServer[],
  providerType: string,
): DiscoveredLlamaServer[] {
  const fits = found.filter((s) => serverFitsProvider(s.kind, providerType))
  const others = found.filter((s) => !serverFitsProvider(s.kind, providerType))
  return [...fits, ...others]
}

/** "127.0.0.1:8090" from "http://127.0.0.1:8090/v1"; the input if not a URL. */
export function serverHost(baseUrl: string | undefined): string {
  if (!baseUrl) return 'the default address'
  try {
    return new URL(baseUrl).host
  } catch {
    return baseUrl
  }
}

/** The one line under Base URL: found, empty, or nothing answers (and why). */
export function serverStatusText(
  baseUrl: string | undefined,
  server: ServerAnswer,
  modelCount: number,
): string {
  const host = serverHost(baseUrl)
  if (server.loading) return `Loading models from ${host}...`
  if (server.answered) {
    if (modelCount === 0) return `Connected to ${host}, but it lists no models.`
    return modelCount === 1 ? '1 model found.' : `${modelCount} models found.`
  }
  return `Could not connect to ${host} (${unreachableText(server.unreachable?.code, server.unreachable?.status)}).`
}

/** Why nothing answered, in plain words (the agent server sends the code). */
export function unreachableText(
  code: UnreachableCode | undefined,
  status?: number,
): string {
  switch (code) {
    case 'refused':
      return 'connection refused'
    case 'timeout':
      return 'the connection timed out'
    case 'http':
      return status
        ? `the server returned error ${status}`
        : 'the server returned an error'
    default:
      return 'the server could not be reached'
  }
}

/**
 * Sumo can use less context than the server holds, never more: the KV cache
 * is fixed when the server loads the model.
 */
export function contextCapText(serverContext: number): string {
  return `Your server supports up to ${serverContext.toLocaleString('en-US')} tokens. Enter that number or less.`
}

/** The red line when the typed window is over the limit. */
export function contextLimitText(
  serverType: boolean,
  limit: number,
  format: (tokens: number) => string,
): string {
  return serverType
    ? contextCapText(limit)
    : `Context window cannot exceed ${format(limit)}.`
}

/** The grey line under the context field when the value is the default. */
export function contextHintText(
  serverType: boolean,
  serverKnows: boolean,
  modelPicked: boolean,
): string | null {
  if (!serverType) return 'Auto-filled based on model'
  if (serverKnows) return 'Detected from your server'
  if (!modelPicked) return null
  return "Your server has not reported this model's context length. Select Test to load the model and detect it."
}
