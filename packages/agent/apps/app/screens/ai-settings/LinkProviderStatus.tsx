import type { FC } from 'react'
import type { LlmProviderConfig } from '@/lib/llm-providers/types'
import { linkedComputers } from '@/lib/sumo/link'
import { linkProviderId } from '@/modules/llm-providers/link-provider'
import { describeLinkProvider } from '../advanced-settings/sumo-link.helpers'
import {
  useLinkAssistant,
  useLinkEnabled,
  useLinked,
  useLinkRunning,
} from '../advanced-settings/sumo-link.hooks'

/** A SumoLink provider's line: whether its computer answers, and its model. */
export const LinkProviderStatus: FC<{
  provider: Pick<LlmProviderConfig, 'id' | 'modelId'>
}> = ({ provider }) => {
  const enabled = useLinkEnabled()
  const on = enabled.data === true
  const running = useLinkRunning(on)
  const linked = useLinked(on && running.data === true)
  const computer = linkedComputers(linked.data).find(
    (one) => linkProviderId(one.id) === provider.id,
  )
  const assistant = useLinkAssistant(computer)
  return describeLinkProvider(
    {
      enabled: on || enabled.isLoading,
      computer,
      assistant: assistant.data,
    },
    provider.modelId,
  )
}
