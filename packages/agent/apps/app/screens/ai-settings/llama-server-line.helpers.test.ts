import { describe, expect, it } from 'bun:test'
import {
  contextCapText,
  contextHintText,
  contextLimitText,
  foundServersText,
  serverFitsProvider,
  serverHost,
  serverKindName,
  serverStatusText,
  sortFoundServers,
  unreachableText,
} from './llama-server-line.helpers'

describe('Sumo: the llama.cpp server line under Base URL', () => {
  const url = 'http://127.0.0.1:8080/v1'

  it('names the host only', () => {
    expect(serverHost(url)).toBe('127.0.0.1:8080')
    expect(serverHost('not a url')).toBe('not a url')
  })

  it('says how many models answered', () => {
    const answered = { loading: false, answered: true }
    expect(serverStatusText(url, answered, 7)).toBe('7 models found.')
    expect(serverStatusText(url, answered, 1)).toBe('1 model found.')
    expect(serverStatusText(url, answered, 0)).toBe(
      'Connected to 127.0.0.1:8080, but it lists no models.',
    )
  })

  it('says when nothing answers, and why, in plain words', () => {
    const down = (
      code: 'refused' | 'timeout' | 'http' | 'other',
      status?: number,
    ) => ({
      loading: false,
      answered: false,
      unreachable: { code, ...(status ? { status } : {}) },
    })
    expect(serverStatusText(url, down('refused'), 0)).toBe(
      'Could not connect to 127.0.0.1:8080 (connection refused).',
    )
    expect(serverStatusText(url, down('timeout'), 0)).toBe(
      'Could not connect to 127.0.0.1:8080 (the connection timed out).',
    )
    expect(serverStatusText(url, down('http', 503), 0)).toBe(
      'Could not connect to 127.0.0.1:8080 (the server returned error 503).',
    )
    expect(serverStatusText(url, down('other'), 0)).toBe(
      'Could not connect to 127.0.0.1:8080 (the server could not be reached).',
    )
    expect(unreachableText('http')).toBe('the server returned an error')
    // No raw fetch text reaches the line.
    expect(serverStatusText(url, down('refused'), 0)).not.toContain('Unable')
    expect(serverStatusText(url, { loading: true, answered: false }, 0)).toBe(
      'Loading models from 127.0.0.1:8080...',
    )
  })

  it("names a found server by kind and puts the provider's kind first", () => {
    expect(serverKindName('ollama')).toBe('Ollama')
    expect(serverKindName('lmstudio')).toBe('LM Studio')
    expect(serverKindName(undefined)).toBe('llama.cpp')
    expect(serverFitsProvider('ollama', 'ollama')).toBe(true)
    expect(serverFitsProvider('llama-cpp', 'ollama')).toBe(false)
    expect(serverKindName('sumo-run')).toBe('SumoServe')
    expect(serverKindName('strata')).toBe('Strata')
    // A llama server never fills a Strata provider, nor Strata a llama one.
    expect(serverFitsProvider('llama-cpp', 'strata')).toBe(false)
    expect(serverFitsProvider('strata', 'strata')).toBe(true)
    expect(serverFitsProvider('strata', 'llama-cpp')).toBe(false)
    // SumoServe and Strata each fill only their own provider.
    expect(serverFitsProvider('sumo-run', 'sumo-run')).toBe(true)
    expect(serverFitsProvider('sumo-run', 'strata')).toBe(false)
    expect(serverFitsProvider('strata', 'sumo-run')).toBe(false)
    expect(serverFitsProvider('lmstudio', 'llama-cpp')).toBe(false)
    const found = [
      {
        baseUrl: 'http://127.0.0.1:8090/v1',
        models: 7,
        kind: 'llama-cpp' as const,
      },
      {
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: 3,
        kind: 'ollama' as const,
      },
    ]
    expect(sortFoundServers(found, 'ollama').map((s) => s.models)).toEqual([
      3, 7,
    ])
    expect(sortFoundServers(found, 'llama-cpp').map((s) => s.models)).toEqual([
      7, 3,
    ])
  })

  it('offers a pick unless one fitting server filled Base URL', () => {
    expect(foundServersText(0, 0, 'ollama')).toBeNull()
    expect(foundServersText(1, 1, 'ollama')).toBeNull()
    expect(foundServersText(1, 0, 'ollama')).toBe(
      'No Ollama server found. Another server is available:',
    )
    expect(foundServersText(2, 0, 'lmstudio')).toBe(
      'No LM Studio server found. Other servers are available:',
    )
    expect(foundServersText(1, 0, 'sumo-run')).toBe(
      'No SumoServe server found. Another server is available:',
    )
    expect(foundServersText(1, 0, 'strata')).toBe(
      'No Strata server found. Another server is available:',
    )
    expect(foundServersText(2, 1, 'llama-cpp')).toBe(
      '2 servers found. Select one:',
    )
  })

  it('caps the context at what the server holds', () => {
    expect(contextCapText(65536)).toBe(
      'Your server supports up to 65,536 tokens. Enter that number or less.',
    )
  })

  it('explains where the context came from', () => {
    expect(contextHintText(false, true, true)).toBe(
      'Auto-filled based on model',
    )
    expect(contextHintText(true, true, true)).toBe('Detected from your server')
    expect(contextHintText(true, false, false)).toBeNull()
    expect(contextHintText(true, false, true)).toContain('Select Test')
    expect(contextLimitText(false, 8000, (n) => `${n / 1000}K`)).toBe(
      'Context window cannot exceed 8K.',
    )
  })
})
