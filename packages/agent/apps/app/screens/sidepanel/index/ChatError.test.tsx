import { beforeAll, describe, expect, it, mock } from 'bun:test'
import {
  type ChatError as ChatErrorEnvelope,
  serializeChatError,
} from '@sumo/shared/schemas/chat-error'
import { type ComponentProps, createElement, type FC } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

type MockButtonProps = ComponentProps<'button'> & {
  variant?: string
  size?: string
}

mock.module('@/components/ui/button', () => ({
  Button: ({
    children,
    variant: _variant,
    size: _size,
    ...props
  }: MockButtonProps) =>
    createElement('button', { type: 'button', ...props }, children),
}))

let ChatError: FC<{
  error: Error
  onRetry?: () => void
  providerType?: string
}>

beforeAll(async () => {
  ChatError = (await import('./ChatError')).ChatError
})

function renderError(error: Error, providerType = 'openai') {
  return renderToStaticMarkup(
    createElement(ChatError, {
      error,
      onRetry: () => {},
      providerType,
    }),
  )
}

function envelopeError(overrides: Partial<ChatErrorEnvelope> = {}): Error {
  return new Error(
    serializeChatError({
      code: 'unknown',
      title: 'Request failed',
      message: 'The model request failed.',
      retryable: true,
      ...overrides,
    }),
  )
}

describe('ChatError legacy string handling', () => {
  it('shows retry for connection errors', () => {
    const html = renderError(new Error('Failed to fetch'))

    expect(html).toContain('Try again')
  })

  it('surfaces an unrecognised message as-is and still offers retry', () => {
    const html = renderError(new Error('The model request failed.'))

    expect(html).toContain('The model request failed.')
    expect(html).toContain('Try again')
  })
})

describe('ChatError envelope handling', () => {
  it('renders the real reason for a provider refusal and hides retry', () => {
    const html = renderError(
      envelopeError({
        code: 'provider_config',
        title: 'Provider not configured',
        message: 'The model you selected is not available on this key.',
        retryable: false,
        provider: 'openai',
      }),
    )

    expect(html).toContain('Provider not configured')
    expect(html).toContain(
      'The model you selected is not available on this key.',
    )
    expect(html).toContain('Open AI settings')
    expect(html).not.toContain('Try again')
  })

  it('surfaces auth failures with the provider status and a settings link', () => {
    const html = renderError(
      envelopeError({
        code: 'auth_failed',
        title: 'Authentication failed',
        message: 'Incorrect API key provided.',
        retryable: false,
        statusCode: 401,
        provider: 'anthropic',
      }),
      'anthropic',
    )

    expect(html).toContain('Authentication failed')
    expect(html).toContain('Incorrect API key provided.')
    expect(html).toContain('Open AI settings')
    expect(html).not.toContain('Try again')
  })

  it('offers retry for a transient provider outage', () => {
    const html = renderError(
      envelopeError({
        code: 'provider_unavailable',
        title: 'Provider unavailable',
        message: 'The provider returned a server error.',
        retryable: true,
        statusCode: 503,
      }),
    )

    expect(html).toContain('Provider unavailable')
    expect(html).toContain('Try again')
  })

  it('shows the full error always-expanded with a copy control, no toggle', () => {
    const html = renderError(
      envelopeError({
        message: 'The model request failed.',
        details: 'upstream said: connection reset by peer',
      }),
    )

    expect(html).not.toContain('Show details')
    expect(html).toContain('Full error')
    expect(html).toContain('Copy')
    expect(html).toContain('upstream said: connection reset by peer')
  })

  it('renders no full-error block when there is no extra detail', () => {
    const html = renderError(envelopeError({ details: undefined }))

    expect(html).not.toContain('Full error')
  })

  it('suppresses the block when the detail only repeats the message', () => {
    const html = renderError(
      envelopeError({
        message: 'Anthropic session expired. Please sign in again.',
        details: 'Anthropic session expired. Please sign in again.',
      }),
    )

    // The message already shows the whole error, so no redundant block.
    expect(html).toContain('Anthropic session expired. Please sign in again.')
    expect(html).not.toContain('Full error')
  })

  it('keeps the classified message and shows the full server JSON pretty-printed', () => {
    const html = renderError(
      envelopeError({
        code: 'rate_limited',
        title: 'Rate limited',
        message: 'The provider is rate limiting requests.',
        retryable: false,
        provider: 'openrouter',
        details: JSON.stringify({
          error: {
            code: 'RATE_LIMITED',
            metadata: { raw: 'quota 0 of 100' },
          },
        }),
      }),
    )

    // Classified message stays on top...
    expect(html).toContain('The provider is rate limiting requests.')
    // ...and the raw specifics the generic message hid are visible with copy.
    expect(html).not.toContain('Show details')
    expect(html).toContain('Full error')
    expect(html).toContain('Copy')
    expect(html).toContain('RATE_LIMITED')
    expect(html).toContain('quota 0 of 100')
  })

  it('falls back to the server-supplied title for an unknown code', () => {
    const html = renderError(
      envelopeError({
        code: 'unknown',
        title: 'Request failed',
        message: 'something exotic broke',
      }),
    )

    expect(html).toContain('something exotic broke')
  })
})

describe('ChatError never shows a raw JSON body (bug list A5)', () => {
  it("turns the server's turn-running body into plain words", () => {
    const html = renderError(
      new Error('{"error":"An agent turn is already running"}'),
    )
    expect(html).toContain('Still working')
    expect(html).toContain('still working on your last request')
    // The JSON is only under Full error, never the message itself.
    expect(html).not.toContain('Request failed')
    const shown = html.split('Full error')[0]
    expect(shown).not.toContain('{&quot;error')
  })

  it('reads a plain { error: string } body as its words', () => {
    const html = renderError(new Error('{"error":"Model file is missing"}'))
    const shown = html.split('Full error')[0]
    expect(shown).toContain('Model file is missing')
    expect(shown).not.toContain('{&quot;error')
  })
})
