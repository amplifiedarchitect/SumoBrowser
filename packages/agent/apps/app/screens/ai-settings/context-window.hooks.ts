import { useEffect } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { ProviderType } from '@/lib/llm-providers/types'
import { useLlamaContext } from '../advanced-settings/llama-control.hooks'
import { getModelContextLength } from './models'
import type { ProviderFormValues } from './provider-form-schema'
import { listsServerModels, serverProviderKind } from './provider-models.hooks'

export const DEFAULT_CONTEXT_WINDOW = 128000

/**
 * The context window field: filled when a model is picked, and the most it may
 * hold. Catalogue models take the catalogue's window. Sumo: llama.cpp and
 * Strata (and Ollama, LM Studio) take the window the user's own server holds; it is also the cap,
 * since the KV cache is fixed when the server loads the model. When the server
 * reports nothing until the model loads, Test loads it and fills the field.
 */
export function useContextWindow(
  form: UseFormReturn<ProviderFormValues>,
  type: ProviderType,
  baseUrl: string | undefined,
  modelId: string | undefined,
  editing: boolean,
  catalogueContext: number | undefined,
) {
  const serverType = listsServerModels(type)
  const serverContext = useLlamaContext(
    baseUrl || undefined,
    modelId || undefined,
    serverType,
    serverProviderKind(type),
  )
  const serverKnown = serverContext.data ?? undefined

  useEffect(() => {
    if (editing || !modelId) return
    // A custom model has no catalog entry, so fall back to the default rather
    // than keeping whatever the previously selected model left behind: picking
    // gpt-5.5 and then pasting an 8k local model would otherwise save a
    // 1M-token window and overflow it on the first long chat.
    const contextLength = serverType
      ? serverKnown
      : getModelContextLength(type, modelId)
    form.setValue('contextWindow', contextLength || DEFAULT_CONTEXT_WINDOW)
  }, [modelId, type, form, editing, serverType, serverKnown])

  /**
   * After a passing Test: the model is loaded now, so ask again. Unknown
   * before: fill it. Known before (Ollama and LM Studio report a model's
   * maximum until it loads): lower the field to what the loaded model holds.
   */
  const fillAfterTest = async () => {
    if (!serverType) return
    const knewBefore = serverKnown !== undefined
    const after = await serverContext.refetch()
    if (!after.data) return
    const current = form.getValues('contextWindow')
    if (!knewBefore || (typeof current === 'number' && after.data < current)) {
      form.setValue('contextWindow', after.data)
    }
  }

  return {
    serverType,
    /** The most the field may hold; undefined = no limit known. */
    limit: serverType ? serverKnown : catalogueContext || undefined,
    fillAfterTest,
  }
}
