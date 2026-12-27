/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Classifies a failed LLM turn into the shared ChatError envelope.
 *
 * The AI SDK masks stream errors by default (`onError = () => "An error
 * occurred."`) to avoid leaking server internals. Here the "server" is a
 * loopback process on the user's own machine using the user's own credentials,
 * so the mask costs diagnosis without buying isolation - we classify instead,
 * and keep raw upstream text redacted and capped behind `details`.
 */

import {
  APICallError,
  InvalidPromptError,
  LoadAPIKeyError,
  NoSuchModelError,
} from '@ai-sdk/provider'
import {
  type ChatError,
  serializeChatError,
} from '@sumo/shared/schemas/chat-error'
import { NoSuchToolError, RetryError } from 'ai'

export interface ChatErrorContext {
  provider?: string
}

// `details` carries the full scrubbed upstream error so the card can show it and
// the user can copy the whole thing. A credit/quota error's actionable specifics
// live in a JSON body, so a small cut would strip exactly what the user needs.
// Bounded, but large, so a pathological body still cannot flood the wire or card.
const DETAILS_MAX_LENGTH = 20000

const REDACTED = '[REDACTED]'

/**
 * Value-shaped secrets scrubbed out of the full upstream body before it is shown
 * or copied. Redacting by object key is not enough here: the body is arbitrary
 * text (JSON, HTML, or a plain sentence) and a credential can sit inside a
 * non-sensitive field, so these match on the value's shape. Each entry pairs a
 * pattern with its replacement so URL and JSON-value rules can keep surrounding
 * context. Skewed toward over-redaction: a missed token is copied into a bug
 * report, a false positive only hides a value the user did not need.
 */
const SECRET_PATTERNS: [RegExp, string][] = [
  // Provider API keys (OpenAI/Anthropic/Stripe sk-/pk-/rk-) and AWS access keys.
  [/\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{12,}/g, REDACTED],
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  // Bearer tokens and JWTs (three base64url segments).
  [/\bBearer\s+[A-Za-z0-9._-]{12,}/gi, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g, REDACTED],
  // Vendor tokens: GitHub classic + fine-grained, GitLab, Google, Slack.
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{22,}/g, REDACTED],
  [/\bglpat-[A-Za-z0-9_-]{20}/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}/g, REDACTED],
  [/\bya29\.[0-9A-Za-z_-]{20,}/g, REDACTED],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, REDACTED],
  // PEM private key blocks.
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    REDACTED,
  ],
  // Credentials embedded in a URL (scheme://user:pass@host): keep host, drop userinfo.
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s:@/]+:[^\s:@/]+@/gi, `$1${REDACTED}@`],
  // Sensitive JSON string values, matched on the raw text so no object parse is needed.
  [
    /("[^"]*(?:token|secret|password|passwd|api[_-]?key|authorization|credential)[^"]*"\s*:\s*)"[^"]*"/gi,
    `$1"${REDACTED}"`,
  ],
]

function redact(text: string): string {
  return SECRET_PATTERNS.reduce(
    (acc, [pattern, replacement]) => acc.replace(pattern, replacement),
    text,
  )
}

function toDetails(text: string | undefined): string | undefined {
  if (!text) return undefined
  const redacted = redact(text).trim()
  if (!redacted) return undefined
  return redacted.length > DETAILS_MAX_LENGTH
    ? `${redacted.slice(0, DETAILS_MAX_LENGTH)}…`
    : redacted
}

/**
 * The full upstream body is the actionable evidence a generic gateway message
 * hides: OpenRouter-style gateways wrap the real reason in `metadata.raw` while
 * `message` stays vague. Prefer the response body (pretty-printed when it is
 * JSON), then the structured `data.raw`, then the message. Redacted and capped
 * like any other detail.
 */
function upstreamDetails(error: APICallError): string | undefined {
  if (error.responseBody) {
    try {
      return toDetails(JSON.stringify(JSON.parse(error.responseBody), null, 2))
    } catch {
      return toDetails(error.responseBody)
    }
  }
  const raw = (error.data as { raw?: unknown } | undefined)?.raw
  if (raw !== undefined) {
    return toDetails(JSON.stringify(raw, null, 2))
  }
  return toDetails(error.message)
}

/** Upstream text reaches the user, so it gets the same scrub as `details`. */
function safeMessage(text: string, fallback: string): string {
  const redacted = redact(text).trim()
  return redacted || fallback
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return String(error)
}

function retryAfterSeconds(error: APICallError): number | undefined {
  const headers = error.responseHeaders
  if (!headers) return undefined
  const raw = headers['retry-after'] ?? headers['retry-after-ms']
  if (!raw) return undefined
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return undefined
  return headers['retry-after-ms'] ? Math.ceil(value / 1000) : Math.ceil(value)
}

/** What a signed-in plan does not allow, by OpenAI's and GitHub's own codes. */
function fromPlan(text: string, ctx: ChatErrorContext): ChatError | null {
  const base = { provider: ctx.provider, retryable: false }
  if (text.includes('subscription_sharing_usage_limit_exceeded')) {
    return {
      ...base,
      code: 'rate_limited',
      title: 'ChatGPT plan limit reached',
      message:
        "You have reached your ChatGPT plan's limit for apps. See Settings > Usage in ChatGPT.",
      details: toDetails(text),
    }
  }
  if (text.includes('subscription_sharing_user_not_eligible')) {
    return {
      ...base,
      code: 'auth_failed',
      title: 'This ChatGPT account cannot be used',
      message:
        'OpenAI does not allow this ChatGPT account to be used in other apps. Use an API key or another provider.',
      details: toDetails(text),
    }
  }
  if (text.includes('model_not_supported')) {
    return {
      ...base,
      code: 'provider_config',
      title: 'Model not available on your account',
      message: 'Select another model for this provider in Settings.',
      details: toDetails(text),
    }
  }
  return null
}

function fromApiCallError(
  error: APICallError,
  ctx: ChatErrorContext,
): ChatError {
  const plan = fromPlan(`${error.message} ${error.responseBody}`, ctx)
  if (plan) return plan
  const base = {
    provider: ctx.provider,
    statusCode: error.statusCode,
    details: upstreamDetails(error),
  }
  switch (error.statusCode) {
    case 401:
    case 403:
      return {
        ...base,
        code: 'auth_failed',
        title: 'Authentication failed',
        message: safeMessage(
          error.message,
          'The provider rejected your credentials. Check your API key in AI settings.',
        ),
        retryable: false,
      }
    case 429:
      return {
        ...base,
        code: 'rate_limited',
        title: 'Rate limited',
        message: safeMessage(
          /^too many requests\.?$/i.test(error.message.trim())
            ? ''
            : error.message,
          'Too many requests in a short time. Wait a minute and try again, or choose another model.',
        ),
        retryable: true,
        retryAfterSeconds: retryAfterSeconds(error),
      }
    case 413:
      return {
        ...base,
        code: 'context_length',
        title: 'Conversation too long',
        message: safeMessage(
          error.message,
          'This conversation exceeded the model context window. Start a new chat or select a model with a larger window.',
        ),
        retryable: false,
      }
    default:
      break
  }

  if (error.statusCode !== undefined && error.statusCode >= 500) {
    return {
      ...base,
      code: 'provider_unavailable',
      title: 'Provider unavailable',
      message: safeMessage(
        error.message,
        'The model provider returned a server error. This is usually temporary.',
      ),
      retryable: true,
    }
  }

  return {
    ...base,
    code: 'unknown',
    title: 'Request failed',
    message: safeMessage(error.message, 'The model request failed.'),
    retryable: error.isRetryable,
  }
}

/** Last-resort rungs for errors that carry no structured evidence at all. */
function fromMessage(message: string, ctx: ChatErrorContext): ChatError | null {
  const plan = fromPlan(message, ctx)
  if (plan) return plan
  const lower = message.toLowerCase()

  if (lower.includes('failed to fetch') || lower.includes('fetch failed')) {
    return {
      code: 'connection_failed',
      title: 'Connection failed',
      message:
        'Could not reach the model provider. Check your network connection and any local provider URL.',
      retryable: true,
      provider: ctx.provider,
      details: toDetails(message),
    }
  }

  if (
    lower.includes('context length') ||
    lower.includes('context_length_exceeded') ||
    lower.includes('too many tokens') ||
    lower.includes('maximum context')
  ) {
    return {
      code: 'context_length',
      title: 'Conversation too long',
      message:
        'This conversation exceeded the model context window. Start a new chat or select a model with a larger window.',
      retryable: false,
      provider: ctx.provider,
      details: toDetails(message),
    }
  }

  if (
    lower.includes('content filter') ||
    lower.includes('content_filter') ||
    lower.includes('content policy')
  ) {
    return {
      code: 'content_filter',
      title: 'Content was rejected',
      message:
        'The provider rejected the content being sent or generated. Try rephrasing and send it again.',
      retryable: false,
      provider: ctx.provider,
      details: toDetails(message),
    }
  }

  if (
    lower.includes('requires apikey') ||
    lower.includes('requires baseurl') ||
    lower.includes('requires oauth') ||
    lower.includes('not authenticated with') ||
    lower.includes('is required for')
  ) {
    return {
      code: 'provider_config',
      title: 'Provider not configured',
      message: safeMessage(message, 'This provider is not fully configured.'),
      retryable: false,
      provider: ctx.provider,
      details: toDetails(message),
    }
  }

  return null
}

/** Maps any thrown value onto the envelope the client renders. */
/**
 * The tool name of a NoSuchToolError. The one that reaches the stream's error
 * handler has lost the SDK's marker, so its name and message are read too.
 */
function unavailableToolName(error: unknown): string | undefined {
  if (NoSuchToolError.isInstance(error)) return error.toolName
  if (!(error instanceof Error) || error.name !== 'AI_NoSuchToolError') {
    return undefined
  }
  return /unavailable tool '([^']+)'/.exec(error.message)?.[1] ?? 'a tool'
}

export function toChatError(
  error: unknown,
  ctx: ChatErrorContext = {},
): ChatError {
  // The SDK wraps exhausted retries; the last failure is the informative one.
  if (RetryError.isInstance(error)) {
    return toChatError(error.lastError ?? error.errors.at(-1), ctx)
  }

  if (APICallError.isInstance(error)) {
    return fromApiCallError(error, ctx)
  }

  // Sumo: a call to a tool the model was not offered (Social media mode offers
  // only a person's tools). Nothing ran; say so plainly, not "Request failed".
  const unavailableTool = unavailableToolName(error)
  if (unavailableTool) {
    return {
      code: 'unknown',
      title: 'Tool not available',
      message: `"${unavailableTool}" is not available in this mode and was not run.`,
      retryable: false,
      provider: ctx.provider,
    }
  }

  if (LoadAPIKeyError.isInstance(error) || NoSuchModelError.isInstance(error)) {
    return {
      code: 'provider_config',
      title: 'Provider not configured',
      message: safeMessage(
        error.message,
        'This provider is not fully configured.',
      ),
      retryable: false,
      provider: ctx.provider,
      details: toDetails(error.message),
    }
  }

  if (InvalidPromptError.isInstance(error)) {
    return {
      code: 'context_length',
      title: 'Message could not be sent',
      message: safeMessage(error.message, 'This message could not be sent.'),
      retryable: false,
      provider: ctx.provider,
      details: toDetails(error.message),
    }
  }

  const message = errorText(error)
  const matched = fromMessage(message, ctx)
  if (matched) return matched

  return {
    code: 'unknown',
    title: 'Request failed',
    message: safeMessage(message, 'An unexpected error occurred.'),
    retryable: true,
    provider: ctx.provider,
    // The raw error is the only evidence for an error the AI SDK could not
    // classify; carry it scrubbed so the card can show it when it adds detail.
    details: toDetails(message),
  }
}

/** Serialized form for the `errorText` field of a UI message stream chunk. */
export function toChatErrorText(
  error: unknown,
  ctx: ChatErrorContext = {},
): string {
  return serializeChatError(toChatError(error, ctx))
}
