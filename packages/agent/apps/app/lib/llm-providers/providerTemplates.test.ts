import { describe, expect, it } from 'bun:test'
import {
  getDefaultBaseUrlForProviders,
  isKeylessProvider,
  providerTemplates,
  providerTypeOptions,
} from './providerTemplates'

describe('providerTemplates', () => {
  it('uses ChatGPT as the display name for new ChatGPT providers', () => {
    const template = providerTemplates.find(
      (provider) => provider.id === 'chatgpt-pro',
    )

    expect(template).toMatchObject({
      name: 'ChatGPT',
      defaultModelId: 'gpt-5.5',
      contextWindow: 1050000,
    })
  })
})

describe('Sumo: llama.cpp provider', () => {
  it('is offered as a keyless local provider on 127.0.0.1:8080', () => {
    expect(providerTypeOptions.map((o) => o.value)).toContain('llama-cpp')
    expect(
      providerTemplates.find((provider) => provider.id === 'llama-cpp'),
    ).toMatchObject({
      name: 'llama.cpp',
      defaultBaseUrl: 'http://127.0.0.1:8080/v1',
    })
    expect(getDefaultBaseUrlForProviders('llama-cpp')).toBe(
      'http://127.0.0.1:8080/v1',
    )
  })

  it('treats only the local servers as keyless', () => {
    expect(isKeylessProvider('llama-cpp')).toBe(true)
    expect(isKeylessProvider('ollama')).toBe(true)
    expect(isKeylessProvider('lmstudio')).toBe(true)
    expect(isKeylessProvider('openai')).toBe(false)
    expect(isKeylessProvider('openai-compatible')).toBe(false)
  })

  it('defaults the other local servers to 127.0.0.1, not localhost', () => {
    expect(getDefaultBaseUrlForProviders('ollama')).toBe(
      'http://127.0.0.1:11434/v1',
    )
    expect(getDefaultBaseUrlForProviders('lmstudio')).toBe(
      'http://127.0.0.1:1234/v1',
    )
  })
})

describe('Sumo: SumoServe and Strata providers', () => {
  it('offers SumoServe next to llama.cpp, keyless, on 8790', () => {
    const values = providerTypeOptions.map((o) => o.value)
    expect(values.indexOf('sumo-run')).toBe(values.indexOf('llama-cpp') + 1)
    expect(
      providerTemplates.find((provider) => provider.id === 'sumo-run'),
    ).toMatchObject({
      name: 'SumoServe',
      defaultBaseUrl: 'http://127.0.0.1:8790/v1',
      defaultModelId: '',
    })
    expect(getDefaultBaseUrlForProviders('sumo-run')).toBe(
      'http://127.0.0.1:8790/v1',
    )
    expect(isKeylessProvider('sumo-run')).toBe(true)
  })

  // Strata stays an option beside SumoServe.
  it('keeps Strata as its own provider, keyless, on 8080', () => {
    const values = providerTypeOptions.map((o) => o.value)
    expect(values.indexOf('strata')).toBe(values.indexOf('sumo-run') + 1)
    expect(
      providerTemplates.find((provider) => provider.id === 'strata'),
    ).toMatchObject({
      name: 'Strata',
      defaultBaseUrl: 'http://127.0.0.1:8080/v1',
      defaultModelId: '',
    })
    expect(getDefaultBaseUrlForProviders('strata')).toBe(
      'http://127.0.0.1:8080/v1',
    )
    expect(isKeylessProvider('strata')).toBe(true)
  })
})
