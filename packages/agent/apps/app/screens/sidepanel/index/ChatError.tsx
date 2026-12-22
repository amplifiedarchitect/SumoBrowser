import {
  type ChatError as ChatErrorEnvelope,
  parseChatErrorEnvelope,
} from '@sumo/shared/schemas/chat-error'
import { AlertCircle, RefreshCw } from 'lucide-react'
import type { FC } from 'react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'

export interface ChatErrorProps {
  error: Error
  onRetry?: () => void
  providerType?: string
}

interface ChatErrorView {
  title: string
  text: string
  url?: string
  linkLabel?: string
  details?: string
  canRetry: boolean
}

/**
 * Copy for codes the extension knows about. The server also sends a title and
 * message, used as-is for codes shipped after this build.
 */
const CODE_COPY: Partial<
  Record<ChatErrorEnvelope['code'], { title: string; linkLabel: string }>
> = {
  rate_limited: { title: 'Rate limited', linkLabel: 'Learn more' },
  auth_failed: {
    title: 'Authentication failed',
    linkLabel: 'Open AI settings',
  },
  provider_config: {
    title: 'Provider not configured',
    linkLabel: 'Open AI settings',
  },
  connection_failed: {
    title: 'Connection failed',
    linkLabel: 'View troubleshooting guide',
  },
  context_length: { title: 'Conversation too long', linkLabel: 'Learn more' },
  content_filter: { title: 'Content was rejected', linkLabel: 'Learn more' },
  provider_unavailable: {
    title: 'Provider unavailable',
    linkLabel: 'Learn more',
  },
}

const AI_SETTINGS_URL = '/app.html#/settings/ai'

function fromEnvelope(envelope: ChatErrorEnvelope): ChatErrorView {
  const known = CODE_COPY[envelope.code]
  const url =
    envelope.docsUrl ??
    (envelope.code === 'auth_failed' || envelope.code === 'provider_config'
      ? AI_SETTINGS_URL
      : undefined)

  return {
    title: known?.title ?? envelope.title,
    text: envelope.message,
    url,
    linkLabel: known?.linkLabel,
    details: envelope.details,
    canRetry: envelope.retryable,
  }
}

/**
 * Fallback for bare strings: client-side fetch failures, an older agent server,
 * or an error raised outside the classifier.
 */
function fromMessage(message: string): ChatErrorView {
  // All chat requests go through the local Sumo agent server, so any
  // fetch failure is always a local connection issue.
  if (message.includes('Failed to fetch') || message.includes('fetch failed')) {
    return {
      title: 'Connection failed',
      text: 'Unable to connect to the local Sumo agent server.',
      canRetry: true,
    }
  }

  // Sumo: a JSON body is never shown as it is. The server's
  // bodies are { error: "..." } or { error: { message } }; known ones get
  // plain words, and the raw body goes under Full error.
  let text = message
  let details: string | undefined
  const jsonStart = message.indexOf('{')
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(message.slice(jsonStart))
      const said =
        typeof parsed?.error === 'string'
          ? parsed.error
          : typeof parsed?.error?.message === 'string'
            ? parsed.error.message
            : typeof parsed?.message === 'string'
              ? parsed.message
              : undefined
      details = message
      text = said ?? ''
    } catch {}
  }
  const plain = PLAIN_WORDS.find(([pattern]) => pattern.test(text))
  if (plain) {
    return {
      title: plain[1],
      text: plain[2],
      details: details ?? message,
      canRetry: true,
    }
  }

  // Extract URL if present
  const urlMatch = text.match(/https?:\/\/[^\s]+/)
  const url = urlMatch?.[0]
  if (url) {
    text = text.replace(url, '').replace(/\s+/g, ' ').trim()
  }

  return {
    title: 'Request failed',
    text: text || 'The request could not be completed. Please try again.',
    url,
    details,
    canRetry: true,
  }
}

/** Server messages a person should never read as they are: title and words. */
const PLAIN_WORDS: ReadonlyArray<[RegExp, string, string]> = [
  [
    /agent turn is already running/i,
    'Still working',
    'The assistant is still working on your last request. Your message will be delivered as soon as possible.',
  ],
  [
    /no turn is running/i,
    'No active task',
    'The previous task has already ended. Send your message again to continue.',
  ],
  [
    /conversation not found/i,
    'Conversation not found',
    'This conversation is no longer on the server. Start a new one.',
  ],
]

function buildView(message: string): ChatErrorView {
  const envelope = parseChatErrorEnvelope(message)
  return envelope ? fromEnvelope(envelope) : fromMessage(message)
}

/** Pretty-print JSON details; leave already-formatted or non-JSON text as-is. */
function formatErrorDetails(details: string): string {
  try {
    return JSON.stringify(JSON.parse(details), null, 2)
  } catch {
    return details
  }
}

export const ChatError: FC<ChatErrorProps> = ({ error, onRetry }) => {
  const [copiedDetails, setCopiedDetails] = useState(false)
  const view = buildView(error.message)

  const canRetry = !!onRetry && view.canRetry

  const detailsText = view.details ? formatErrorDetails(view.details) : ''

  // Copy targets the full string, not the DOM, so the whole error is copied even
  // though the block clips it to a scroll area on screen.
  const copyDetails = async () => {
    if (!detailsText) return
    try {
      await navigator.clipboard.writeText(detailsText)
      setCopiedDetails(true)
      window.setTimeout(() => setCopiedDetails(false), 1500)
    } catch {
      setCopiedDetails(false)
    }
  }

  return (
    <div className="mx-4 flex flex-col items-center justify-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
      <div className="flex items-center gap-2 text-muted-foreground">
        <AlertCircle className="h-5 w-5" />
        <span className="font-medium text-sm">{view.title}</span>
      </div>
      <p className="text-center text-destructive text-xs">{view.text}</p>
      {view.url && view.linkLabel && (
        <a
          href={view.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground text-xs underline hover:text-foreground"
        >
          {view.linkLabel}
        </a>
      )}
      {detailsText && detailsText !== view.text && (
        <div className="w-full">
          <div className="mb-1 flex items-center justify-between px-0.5">
            <span className="text-[10px] text-muted-foreground uppercase tracking-wide">
              Full error
            </span>
            <button
              type="button"
              onClick={copyDetails}
              className="text-[10px] text-muted-foreground underline hover:text-foreground"
            >
              {copiedDetails ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-muted p-2 text-left text-[10px] text-muted-foreground">
            {detailsText}
          </pre>
        </div>
      )}
      {canRetry && (
        <Button
          variant="outline"
          size="sm"
          onClick={onRetry}
          className="mt-1 gap-2"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Try again
        </Button>
      )}
    </div>
  )
}
