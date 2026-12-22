import { ExternalLink, X } from 'lucide-react'
import { type FC, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ProviderIcon } from '@/lib/llm-providers/providerIcons'

/** SumoServe's page: what it does, the download and the model catalog. */
export const SUMO_RUN_URL = 'https://amplifiedarchitect.com/sumo/serve/'

const HIDDEN_KEY = 'sumo.sumoRunPromoHidden'

function promoHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * "Try SumoServe", above Add a provider, for people with no SumoServe provider.
 * SumoServe is optional (most people bring their own provider or a
 * subscription), so the card says what it does once and can be hidden for good.
 * Copy: the benefit first; no sentence leads with a model size,
 * a speed or a graphics card. The title and one line, read in one
 * glance.
 */
export const SumoRunPromo: FC = () => {
  const [hidden, setHidden] = useState(promoHidden)
  if (hidden) return null

  const hide = () => {
    try {
      localStorage.setItem(HIDDEN_KEY, '1')
    } catch {
      // Hidden for this visit only.
    }
    setHidden(true)
  }

  return (
    <section
      aria-label="SumoServe"
      className="relative rounded-xl border border-border bg-card p-5 shadow-sm"
    >
      <button
        type="button"
        onClick={hide}
        aria-label="Hide SumoServe"
        className="absolute top-3 right-3 rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        <X className="size-4" />
      </button>
      <div className="flex items-start gap-3 pr-6">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-blue)]/10">
          <ProviderIcon type="sumo-run" size={22} />
        </span>
        <div className="min-w-0 space-y-2">
          <h3 className="font-semibold">Your own private AI, on this PC</h3>
          <p className="text-muted-foreground text-sm">
            Free and private: works offline, and nothing you ask leaves this PC.
          </p>
          <Button asChild size="sm">
            <a href={SUMO_RUN_URL} target="_blank" rel="noreferrer">
              Get SumoServe
              <ExternalLink className="size-3.5" />
            </a>
          </Button>
        </div>
      </div>
    </section>
  )
}
