import { describe, expect, it } from 'bun:test'
import {
  goneServerModel,
  listsServerModels,
  serverProviderKind,
} from './provider-models.hooks'

const served = [
  { modelId: 'qwen3.8-27b', contextLength: 0 },
  { modelId: 'qwen3.8-flash-next', contextLength: 0 },
]

describe('Sumo: the picker lists the server models now', () => {
  it('reads local servers from the server, the rest from the catalogue', () => {
    expect(listsServerModels('llama-cpp')).toBe(true)
    expect(listsServerModels('strata')).toBe(true)
    expect(listsServerModels('sumo-run')).toBe(true)
    expect(listsServerModels('ollama')).toBe(true)
    expect(listsServerModels('lmstudio')).toBe(true)
    expect(listsServerModels('anthropic')).toBe(false)
    expect(serverProviderKind('ollama')).toBe('ollama')
    expect(serverProviderKind('openai')).toBeUndefined()
  })

  it('flags a saved model the server no longer has', () => {
    expect(goneServerModel(true, served, 'gemma-4-26b')).toBe('gemma-4-26b')
  })

  it('does not flag a model the server has, or an empty choice', () => {
    expect(goneServerModel(true, served, 'qwen3.8-27b')).toBeNull()
    expect(goneServerModel(true, served, '')).toBeNull()
    expect(goneServerModel(true, served, undefined)).toBeNull()
  })

  it('proves nothing while the server has not answered or lists nothing', () => {
    expect(goneServerModel(false, served, 'gemma-4-26b')).toBeNull()
    expect(goneServerModel(true, [], 'gemma-4-26b')).toBeNull()
  })
})
