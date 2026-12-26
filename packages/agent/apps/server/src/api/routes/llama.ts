/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: load state, "unload now" and the model list for the local llama.cpp
 * runtime, proxied server-side so the extension never needs network access of
 * its own. A llama.cpp model manager that loads models on demand answers
 * GET /api/ps and POST /api/unload; a stock llama-server has neither, so
 * unload falls back to a one-token completion with keep_alive 0. Both serve
 * GET /v1/models.
 *
 * The add-model dialog also asks: which local ports answer at all
 * (GET /discover), each model's load state, and how many tokens of context
 * the server holds for a model (GET /context), so nobody types it by hand.
 */

import { zValidator } from '@hono/zod-validator'
import {
  LLAMA_CPP_DEFAULT_BASE_URL,
  STRATA_SERVICE,
  SUMO_RUN_SERVICE,
} from '@sumo/shared/constants/urls'
import { Hono } from 'hono'
import { z } from 'zod'
import { unloadLlamaModel } from '../../lib/llama-unload'
import { logger } from '../../lib/logger'
import { normalizeProviderBaseUrl } from '../../lib/url-normalize'

const REQUEST_TIMEOUT_MS = 10_000

/**
 * The provider type the add-model dialog asks for: Ollama and LM Studio tell
 * each model's state and context through their own APIs; llama.cpp, Strata and
 * SumoServe through /v1/models and /props.
 */
const ProviderKindSchema = z.enum([
  'llama-cpp',
  'strata',
  'sumo-run',
  'ollama',
  'lmstudio',
])
type ProviderKind = z.infer<typeof ProviderKindSchema>

const LlamaControlSchema = z.object({
  /** The llama.cpp provider's base URL, e.g. http://127.0.0.1:8080/v1. */
  baseUrl: z.string().url().optional(),
  /** Model id for the no-/api/unload fallback. */
  model: z.string().min(1).optional(),
  /** Which kind of server the provider is (default llama.cpp). */
  kind: ProviderKindSchema.optional(),
})

function runtimeOrigin(baseUrl: string | undefined): string {
  return normalizeProviderBaseUrl(baseUrl || LLAMA_CPP_DEFAULT_BASE_URL)
    .replace(/\/+$/, '')
    .replace(/\/v1$/, '')
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

/**
 * Why a server did not answer, as a code the add-model dialog puts in plain
 * words (llama-server-line.helpers): `reason` keeps the raw text for logs.
 */
export type UnreachableCode = 'refused' | 'timeout' | 'http' | 'other'

export interface Unreachable {
  reason: string
  reasonCode: UnreachableCode
  /** The HTTP status, for 'http'. */
  status?: number
}

/** A fetch that threw: refused (Bun: ConnectionRefused), timed out, or else. */
export function unreachable(error: unknown): Unreachable {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown }
  const text = `${String(code ?? '')} ${errorMessage(error, '')}`
  const reasonCode: UnreachableCode =
    name === 'TimeoutError' || name === 'AbortError'
      ? 'timeout'
      : /ConnectionRefused|ECONNREFUSED|Unable to connect/i.test(text)
        ? 'refused'
        : 'other'
  return { reason: errorMessage(error, 'unreachable'), reasonCode }
}

/** A server that answered with an HTTP error. */
export function httpFailure(status: number): Unreachable {
  return { reason: `status ${status}`, reasonCode: 'http', status }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

/** Model ids from an OpenAI-style /v1/models body ({ data: [{ id }] }). */
function modelIds(body: unknown): string[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  const ids = data
    .filter((entry) => isChatModel((entry ?? {}) as Record<string, unknown>))
    .map((entry) => (entry as { id?: unknown } | null)?.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
  return [...new Set(ids)]
}

/**
 * Ports a local OpenAI-style server usually listens on, in order: llama.cpp
 * (8080), model managers (8090, 8091), Strata (8095), SumoServe (8790), vLLM and
 * others (8000, 5000), LM Studio (1234), Ollama (11434).
 */
export const LLAMA_DISCOVER_PORTS = [
  8080, 8090, 8091, 8095, 8790, 8000, 5000, 1234, 11434,
]
const DISCOVER_TIMEOUT_MS = 1_500

export interface LlamaModelEntry {
  id: string
  /** 'loaded' / 'unloaded' (/ 'loading', 'failed') when the server says. */
  state?: string
  /** Tokens one request can use, when the server says without loading. */
  contextLength?: number
  /** SumoServe and Strata: every model they run reads pictures. */
  supportsImages?: boolean
}

function positiveInt(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : undefined
}

/**
 * One request's context from llama-server's own arguments: -c/--ctx-size,
 * split over -np/--parallel slots unless the KV cache is unified. Undefined
 * when absent or 0 (0 = the model's training length, unknown here).
 */
export function contextFromArgs(args: readonly string[]): number | undefined {
  const values = new Map<string, string>()
  const flags = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    const eq = arg.indexOf('=')
    if (arg.startsWith('-') && eq > 0) {
      values.set(arg.slice(0, eq), arg.slice(eq + 1))
      continue
    }
    flags.add(arg)
    const next = args[i + 1]
    if (arg.startsWith('-') && next !== undefined && !next.startsWith('-')) {
      values.set(arg, next)
      i++
    }
  }
  const pick = (...names: string[]) =>
    names.map((name) => values.get(name)).find((v) => v !== undefined)
  const ctx = positiveInt(pick('-c', '--ctx-size'))
  if (ctx === undefined) return undefined
  const slots = positiveInt(pick('-np', '--parallel')) ?? 1
  const unified = flags.has('-kvu') || flags.has('--kv-unified')
  return slots > 1 && !unified ? Math.floor(ctx / slots) : ctx
}

/** The same from a router preset (INI: `ctx-size = 65536`, `parallel = 2`). */
export function contextFromPreset(ini: string): number | undefined {
  const args: string[] = []
  for (const line of ini.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z][\w-]*)\s*=\s*(.*?)\s*$/)
    if (!match?.[1]) continue
    const key = match[1].toLowerCase()
    const flag = key.length === 1 || key === 'np' || key === 'kvu' ? '-' : '--'
    const value = match[2] ?? ''
    if (/^(true|1|on)$/i.test(value)) args.push(`${flag}${key}`)
    else args.push(`${flag}${key}`, value)
  }
  return contextFromArgs(args)
}

/**
 * Names of models that do not chat in text: speech (Whisper, TTS voices),
 * audio-in models (Omni, captioners), image makers (Stable Diffusion, SDXL,
 * Flux, Qwen-Image), embeddings and rerankers. Vision chat models chat.
 */
const NOT_CHAT_NAME =
  /whisper|(^|[^a-z])(tts|stt|asr|sd3?|sdxl)([^a-z]|$)|kokoro|piper|bark|voxtral|parler|musicgen|omni|caption|audio|speech|voice|stable-?diffusion|flux|qwen-?image|z-?image|hidream|embed|rerank/i

/**
 * Whether the picker may offer a model (Sumo never tries to load
 * an image or audio model for chat). The server's word first (OpenAI-style
 * architecture modalities, a type), then its names: the id, the display name,
 * the family and the file.
 */
export function isChatModel(entry: Record<string, unknown>): boolean {
  const arch = (entry.architecture ?? {}) as Record<string, unknown>
  const output = arch.output_modalities
  if (Array.isArray(output) && !output.includes('text')) return false
  const input = arch.input_modalities
  if (Array.isArray(input) && input.includes('audio')) return false
  const type = typeof entry.type === 'string' ? entry.type.toLowerCase() : ''
  if (/embed|rerank|image|audio|speech|tts|stt/.test(type)) return false
  const details = (entry.details ?? {}) as Record<string, unknown>
  const names = [
    entry.id,
    entry.name,
    entry.model,
    entry.display_name,
    entry.family,
    entry.gguf,
    details.family,
  ].filter((name): name is string => typeof name === 'string')
  return !names.some((name) => NOT_CHAT_NAME.test(name))
}

/**
 * Model ids with what the server tells about each without loading it:
 * a router llama-server (status.value, status.args, status.preset), a model
 * manager like Sumo's broker (loaded, ctx_per_slot), a stock llama-server
 * (meta.n_ctx).
 */
export function modelEntries(body: unknown): LlamaModelEntry[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  const seen = new Set<string>()
  const entries: LlamaModelEntry[] = []
  for (const raw of data) {
    const entry = (raw ?? {}) as Record<string, unknown>
    const id = entry.id
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue
    seen.add(id)
    if (!isChatModel(entry)) continue
    const status = (entry.status ?? {}) as Record<string, unknown>
    const meta = (entry.meta ?? {}) as Record<string, unknown>
    const state =
      typeof status.value === 'string'
        ? status.value
        : typeof entry.loaded === 'boolean'
          ? entry.loaded
            ? 'loaded'
            : 'unloaded'
          : undefined
    const contextLength =
      positiveInt(entry.ctx_per_slot) ??
      (Array.isArray(status.args)
        ? contextFromArgs(status.args.map(String))
        : undefined) ??
      (typeof status.preset === 'string'
        ? contextFromPreset(status.preset)
        : undefined) ??
      positiveInt(meta.n_ctx)
    entries.push({
      id,
      ...(state ? { state } : {}),
      ...(contextLength ? { contextLength } : {}),
    })
  }
  return entries
}

/** A loaded server's per-request context from /props (0 = not known). */
async function propsContext(
  origin: string,
  model: string | undefined,
): Promise<number | undefined> {
  const query = model ? `?model=${encodeURIComponent(model)}` : ''
  try {
    const res = await fetchWithTimeout(`${origin}/props${query}`, {
      method: 'GET',
    })
    if (!res.ok) return undefined
    const body = (await res.json()) as {
      default_generation_settings?: { n_ctx?: unknown }
    }
    return positiveInt(body.default_generation_settings?.n_ctx)
  } catch {
    return undefined
  }
}

/** A GET or POST that answers JSON, or undefined (any failure). */
async function jsonOrUndefined(
  url: string,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
  body?: unknown,
): Promise<unknown> {
  try {
    const res = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined
        ? {}
        : {
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    return res.ok ? await res.json() : undefined
  } catch {
    return undefined
  }
}

/** The kind of server Find server reports, so a pick fits the provider. */
export type LocalServerKind =
  | 'llama-cpp'
  | 'strata'
  | 'sumo-run'
  | 'ollama'
  | 'lmstudio'

/**
 * SumoServe and Strata (the server SumoServe is built from) name themselves at
 * /health ({ service: 'sumo-run' | 'strata', ... }); anything else is neither.
 */
export async function strataServiceKind(
  origin: string,
  timeoutMs: number,
): Promise<'sumo-run' | 'strata' | undefined> {
  const health = await jsonOrUndefined(`${origin}/health`, timeoutMs)
  const service = (health as { service?: unknown } | undefined)?.service
  if (service === SUMO_RUN_SERVICE) return 'sumo-run'
  if (service === STRATA_SERVICE) return 'strata'
  return undefined
}

/**
 * Which kind of server answers at `origin`: SumoServe and Strata say so at /health, Ollama
 * answers /api/tags, LM Studio /api/v0/models; any other OpenAI-style server
 * counts as llama.cpp. Only reads lists; never loads a model.
 */
export async function serverKind(
  origin: string,
  timeoutMs: number,
): Promise<LocalServerKind> {
  const [strata, tags, v0] = await Promise.all([
    strataServiceKind(origin, timeoutMs),
    jsonOrUndefined(`${origin}/api/tags`, timeoutMs),
    jsonOrUndefined(`${origin}/api/v0/models`, timeoutMs),
  ])
  if (strata) return strata
  if (Array.isArray((tags as { models?: unknown } | undefined)?.models)) {
    return 'ollama'
  }
  if (Array.isArray((v0 as { data?: unknown } | undefined)?.data)) {
    return 'lmstudio'
  }
  return 'llama-cpp'
}

/**
 * LM Studio's /api/v0/models: each model's state and context without loading
 * it (the loaded context when loaded, else the model's maximum). Embedding
 * models are left out: they cannot chat.
 */
export function lmStudioEntries(body: unknown): LlamaModelEntry[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  const entries: LlamaModelEntry[] = []
  for (const raw of data) {
    const entry = (raw ?? {}) as Record<string, unknown>
    if (typeof entry.id !== 'string' || entry.id.length === 0) continue
    if (!isChatModel(entry)) continue
    const state =
      entry.state === 'loaded'
        ? 'loaded'
        : entry.state === 'not-loaded'
          ? 'unloaded'
          : undefined
    const contextLength =
      positiveInt(entry.loaded_context_length) ??
      positiveInt(entry.max_context_length)
    entries.push({
      id: entry.id,
      ...(state ? { state } : {}),
      ...(contextLength ? { contextLength } : {}),
    })
  }
  return entries
}

/**
 * Ollama: the installed models (/api/tags) with the loaded ones (/api/ps) and
 * the context each loaded one runs with.
 */
export function ollamaEntries(tags: unknown, ps: unknown): LlamaModelEntry[] {
  const loaded = new Map<string, number | undefined>()
  const running = (ps as { models?: unknown } | undefined)?.models
  for (const raw of Array.isArray(running) ? running : []) {
    const model = (raw ?? {}) as Record<string, unknown>
    const name = typeof model.name === 'string' ? model.name : model.model
    if (typeof name === 'string') {
      loaded.set(name, positiveInt(model.context_length))
    }
  }
  const installed = (tags as { models?: unknown } | undefined)?.models
  const entries: LlamaModelEntry[] = []
  const seen = new Set<string>()
  for (const raw of Array.isArray(installed) ? installed : []) {
    const model = (raw ?? {}) as Record<string, unknown>
    const id = typeof model.name === 'string' ? model.name : model.model
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue
    seen.add(id)
    if (!isChatModel(model)) continue
    const contextLength = loaded.get(id)
    entries.push({
      id,
      state: loaded.has(id) ? 'loaded' : 'unloaded',
      ...(contextLength ? { contextLength } : {}),
    })
  }
  return entries
}

/**
 * Ollama's /api/show for one model: its num_ctx parameter when set, else the
 * model's own context length (model_info `<arch>.context_length`).
 */
export function ollamaShowContext(body: unknown): number | undefined {
  const show = (body ?? {}) as { parameters?: unknown; model_info?: unknown }
  if (typeof show.parameters === 'string') {
    const numCtx = show.parameters.match(/^\s*num_ctx\s+(\d+)/m)?.[1]
    if (numCtx) return positiveInt(numCtx)
  }
  const info = (show.model_info ?? {}) as Record<string, unknown>
  for (const [key, value] of Object.entries(info)) {
    if (key.endsWith('.context_length')) return positiveInt(value)
  }
  return undefined
}

/**
 * SumoServe's and Strata's own context setting, from /health `max_context`
 * (reported loaded or not, and after a model switch or a restart there).
 */
export async function strataHealthContext(
  origin: string,
): Promise<number | undefined> {
  return (await strataHealth(origin)).context
}

/** What a SumoServe or Strata server holds now: its context and the model it runs. */
export async function strataHealth(
  origin: string,
): Promise<{ context?: number; model?: string }> {
  const health = (await jsonOrUndefined(`${origin}/health`)) as
    | { max_context?: unknown; model?: unknown }
    | undefined
  const model = typeof health?.model === 'string' ? health.model.trim() : ''
  return {
    context: positiveInt(health?.max_context),
    model: model || undefined,
  }
}

function isStrataKind(kind: ProviderKind | undefined): boolean {
  return kind === 'sumo-run' || kind === 'strata'
}

/** The model list in the provider's own terms, from /v1/models' body first. */
async function entriesFor(
  origin: string,
  kind: ProviderKind | undefined,
  v1Body: unknown,
): Promise<LlamaModelEntry[]> {
  if (kind === 'lmstudio') {
    const v0 = await jsonOrUndefined(`${origin}/api/v0/models`)
    if (v0) return lmStudioEntries(v0)
  }
  if (kind === 'ollama') {
    const [tags, ps] = await Promise.all([
      jsonOrUndefined(`${origin}/api/tags`),
      jsonOrUndefined(`${origin}/api/ps`),
    ])
    if (tags) return ollamaEntries(tags, ps)
  }
  if (isStrataKind(kind)) {
    // Every model SumoServe or Strata runs reads pictures (Sumo lists no other),
    // and its context is SumoServe's own setting.
    const contextLength = await strataHealthContext(origin)
    return modelEntries(v1Body).map((entry) => ({
      ...entry,
      ...(contextLength ? { contextLength } : {}),
      supportsImages: true,
    }))
  }
  return modelEntries(v1Body)
}

/**
 * Ollama and LM Studio: their own lists already carry the number (the loaded
 * context, else the model's), and Ollama's /api/show tells it for a model that
 * is not loaded. Neither loads anything.
 */
async function ownApiContext(
  origin: string,
  kind: 'ollama' | 'lmstudio',
  model: string,
  entry: LlamaModelEntry | undefined,
): Promise<{ contextLength: number | null; source?: string; reason?: string }> {
  if (entry?.contextLength) {
    return { contextLength: entry.contextLength, source: kind }
  }
  if (kind === 'ollama' && entry) {
    const shown = ollamaShowContext(
      await jsonOrUndefined(`${origin}/api/show`, REQUEST_TIMEOUT_MS, {
        model,
      }),
    )
    if (shown) return { contextLength: shown, source: 'show' }
  }
  return {
    contextLength: null,
    reason: entry ? 'not reported' : 'model not listed',
  }
}

const LlamaContextSchema = LlamaControlSchema.extend({
  model: z.string().min(1),
})

export function createLlamaRoutes() {
  return new Hono()
    .get('/models', zValidator('query', LlamaControlSchema), async (c) => {
      const { baseUrl, kind } = c.req.valid('query')
      const origin = runtimeOrigin(baseUrl)
      let body: unknown
      try {
        const res = await fetchWithTimeout(`${origin}/v1/models`, {
          method: 'GET',
        })
        if (!res.ok) return c.json({ models: [], ...httpFailure(res.status) })
        body = await res.json()
      } catch (error) {
        return c.json({ models: [], ...unreachable(error) })
      }
      const entries = await entriesFor(origin, kind, body)
      return c.json({ models: entries.map((entry) => entry.id), entries })
    })
    .get('/discover', async (c) => {
      // Only on the user's click (Find server): Sumo probes no port by itself.
      const found = await Promise.all(
        LLAMA_DISCOVER_PORTS.map(async (port) => {
          const baseUrl = `http://127.0.0.1:${port}/v1`
          try {
            const res = await fetch(`${baseUrl}/models`, {
              method: 'GET',
              signal: AbortSignal.timeout(DISCOVER_TIMEOUT_MS),
            })
            const origin = `http://127.0.0.1:${port}`
            if (!res.ok) {
              // A SumoServe or Strata with an API key refuses the list without
              // it, and is still the server the user is looking for.
              const strata = await strataServiceKind(
                origin,
                DISCOVER_TIMEOUT_MS,
              )
              return strata ? { baseUrl, models: 0, kind: strata } : null
            }
            const body = (await res.json()) as { data?: unknown }
            if (!Array.isArray(body?.data)) return null
            const kind = await serverKind(origin, DISCOVER_TIMEOUT_MS)
            return { baseUrl, models: modelIds(body).length, kind }
          } catch {
            return null
          }
        }),
      )
      return c.json({
        servers: found.filter((server) => server !== null),
        ports: LLAMA_DISCOVER_PORTS,
      })
    })
    .get('/context', zValidator('query', LlamaContextSchema), async (c) => {
      const { baseUrl, model, kind } = c.req.valid('query')
      const origin = runtimeOrigin(baseUrl)
      let entry: LlamaModelEntry | undefined
      try {
        const res = await fetchWithTimeout(`${origin}/v1/models`, {
          method: 'GET',
        })
        if (res.ok) {
          const entries = await entriesFor(origin, kind, await res.json())
          entry = entries.find((e) => e.id === model)
        }
      } catch (error) {
        return c.json({
          contextLength: null,
          reason: errorMessage(error, 'unreachable'),
        })
      }
      if (kind === 'lmstudio' || kind === 'ollama') {
        return c.json(await ownApiContext(origin, kind, model, entry))
      }
      if (isStrataKind(kind) && entry?.contextLength) {
        // SumoServe's own setting (/health), loaded or not.
        return c.json({ contextLength: entry.contextLength, source: 'health' })
      }
      // A loaded model: the server's own number. A router or model manager
      // is asked only about a loaded model, so asking never loads one.
      if (entry?.state === 'loaded' || (entry && entry.state === undefined)) {
        const fromProps = await propsContext(
          origin,
          entry.state === undefined ? undefined : model,
        )
        if (fromProps)
          return c.json({ contextLength: fromProps, source: 'props' })
      }
      if (entry?.contextLength) {
        return c.json({
          contextLength: entry.contextLength,
          source: 'models',
        })
      }
      return c.json({
        contextLength: null,
        reason: entry
          ? 'not reported until the model loads'
          : 'model not listed',
      })
    })
    .get('/status', zValidator('query', LlamaControlSchema), async (c) => {
      const origin = runtimeOrigin(c.req.valid('query').baseUrl)
      try {
        const res = await fetchWithTimeout(`${origin}/api/ps`, {
          method: 'GET',
        })
        if (!res.ok) {
          return c.json({ supported: false, reason: `status ${res.status}` })
        }
        const data = (await res.json()) as Record<string, unknown>
        return c.json({ ...data, supported: true })
      } catch (error) {
        logger.warn('llama status probe failed', {
          origin,
          error: errorMessage(error, 'unreachable'),
        })
        return c.json({
          supported: false,
          reason: errorMessage(error, 'unreachable'),
        })
      }
    })
    .post('/unload', zValidator('json', LlamaControlSchema), async (c) => {
      const { baseUrl, model } = c.req.valid('json')
      const result = await unloadLlamaModel(
        runtimeOrigin(baseUrl),
        model,
        REQUEST_TIMEOUT_MS,
      )
      if (result.unloaded) return c.json(result)
      const { reason, failed } = result
      return failed
        ? c.json({ unloaded: false, reason }, 502)
        : c.json({ unloaded: false, reason })
    })
}
