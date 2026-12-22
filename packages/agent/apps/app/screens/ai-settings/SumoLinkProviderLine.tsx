import { Info } from 'lucide-react'
import type { FC } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { SUMO_LINK_TIP } from '../advanced-settings/SumoLinkCard'
import {
  isLinkProvider,
  linkSettingsPath,
  sameTarget,
} from '../advanced-settings/sumo-link.helpers'
import {
  useLinkEnabled,
  useLinkRunning,
  useLinkStatus,
  useSetAiTarget,
} from '../advanced-settings/sumo-link.hooks'

/**
 * "Use this with SumoLink ⓘ" on a local model server's setup (llama.cpp,
 * Strata, Ollama, LM Studio). Ticked: a paired phone uses this server. With
 * the global switch on, "Connect phone" opens the SumoLink card (pairing) in a
 * new tab; with it off, "Enable in global settings" opens the same card with
 * the switch ringed and in view.
 */
export const SumoLinkProviderLine: FC<{ type: string; baseUrl?: string }> = ({
  type,
  baseUrl = '',
}) => (isLinkProvider(type) ? <LinkLine baseUrl={baseUrl} /> : null)

const LinkLine: FC<{ baseUrl: string }> = ({ baseUrl }) => {
  const enabled = useLinkEnabled()
  const on = enabled.data === true
  const running = useLinkRunning(on)
  const status = useLinkStatus(on && running.data === true)
  const setTarget = useSetAiTarget()
  const ticked = sameTarget(status.data?.ai_target ?? '', baseUrl)

  return (
    <div
      className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
      data-testid="sumo-link-line"
    >
      <div className="flex items-center gap-2">
        <Checkbox
          id="sumo-link-use"
          checked={ticked}
          disabled={!on || !status.data || !baseUrl || setTarget.isPending}
          onCheckedChange={(checked) =>
            setTarget.mutate(checked === true ? baseUrl : '', {
              onError: (error) =>
                toast.error(`SumoLink setting failed: ${error.message}`),
            })
          }
        />
        <Label htmlFor="sumo-link-use" className="font-normal">
          Use this with SumoLink
        </Label>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="What is SumoLink?"
              className="text-muted-foreground hover:text-foreground"
            >
              <Info className="size-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-80 text-sm">
            {SUMO_LINK_TIP}
          </PopoverContent>
        </Popover>
      </div>
      {!enabled.isLoading && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto p-0"
          data-testid="sumo-link-connect-phone"
          onClick={() =>
            chrome.tabs.create({
              url: chrome.runtime.getURL(linkSettingsPath()),
            })
          }
        >
          {on ? 'Connect phone' : 'Enable in global settings'}
        </Button>
      )}
    </div>
  )
}
