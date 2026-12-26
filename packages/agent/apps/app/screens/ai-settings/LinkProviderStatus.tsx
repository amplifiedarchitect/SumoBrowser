import type { FC } from 'react'
import { describeLinkProvider } from '../advanced-settings/sumo-link.helpers'
import {
  useLinkAssistant,
  useLinkEnabled,
  useLinked,
  useLinkRunning,
} from '../advanced-settings/sumo-link.hooks'

/** The SumoLink provider's line: whether the other computer answers, and its model. */
export const LinkProviderStatus: FC<{ model: string }> = ({ model }) => {
  const enabled = useLinkEnabled()
  const on = enabled.data === true
  const running = useLinkRunning(on)
  const linked = useLinked(on && running.data === true)
  const assistant = useLinkAssistant(linked.data?.reachable === true)
  return describeLinkProvider(
    {
      enabled: on || enabled.isLoading,
      linked: linked.data,
      assistant: assistant.data,
    },
    model,
  )
}
