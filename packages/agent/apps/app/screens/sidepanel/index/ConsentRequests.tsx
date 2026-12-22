import { Hand, ShieldAlert } from 'lucide-react'
import { type FC, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  answerConsent,
  type ConsentChoice,
  fetchPendingConsent,
  type PendingConsent,
  taskButtonLabel,
} from '@/modules/chat/consent.api'

const POLL_MS = 1000

/** Brings the tab the assistant needs help with to the front. */
async function showTab(tabId: number): Promise<void> {
  try {
    const tab = await chrome.tabs.update(tabId, { active: true })
    if (tab?.windowId !== undefined) {
      await chrome.windows.update(tab.windowId, { focused: true })
    }
  } catch {
    // The tab is gone: the card still says which one it was.
  }
}
/** A new card ignores clicks this long, so a double click never answers it. */
const ARM_MS = 600

interface ConsentRequestsProps {
  conversationId: string
  /** The run is going: only then can a step wait. */
  active: boolean
  /** Whose step it is; another app's agent gets its own heading. */
  heading?: string
}

/**
 * Sumo: the steps of this chat's assistant that wait for the user's approval
 * (another site, typing on a site, a password, a command, a file, a
 * download, a page script). The step runs only after Allow.
 */
export const ConsentRequests: FC<ConsentRequestsProps> = ({
  conversationId,
  active,
  heading = 'Approval required',
}) => {
  const [pending, setPending] = useState<PendingConsent[]>([])
  const [answered, setAnswered] = useState<Set<string>>(() => new Set())
  const [, setTick] = useState(0)
  const shownAt = useRef(new Map<string, number>())

  useEffect(() => {
    if (!active) {
      setPending([])
      return
    }
    let stopped = false
    const poll = async () => {
      try {
        const list = await fetchPendingConsent(conversationId)
        if (!stopped) setPending(list)
      } catch {
        // The server may be restarting; the next poll tries again.
      }
    }
    void poll()
    const timer = setInterval(poll, POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [active, conversationId])

  const visible = pending.filter((item) => !answered.has(item.id))
  const now = Date.now()
  for (const item of visible) {
    if (!shownAt.current.has(item.id)) shownAt.current.set(item.id, now)
  }

  // Re-render once the newest card is armed.
  const newest = visible[0] ? shownAt.current.get(visible[0].id) : undefined
  useEffect(() => {
    if (newest === undefined) return
    const wait = newest + ARM_MS - Date.now()
    if (wait <= 0) return
    const timer = setTimeout(() => setTick((n) => n + 1), wait)
    return () => clearTimeout(timer)
  }, [newest])

  if (visible.length === 0) return null

  const answer = (item: PendingConsent, choice: ConsentChoice) => {
    setAnswered((prev) => new Set(prev).add(item.id))
    void answerConsent(conversationId, item.id, choice).catch(() => {
      // Not answered: show the card again.
      setAnswered((prev) => {
        const next = new Set(prev)
        next.delete(item.id)
        return next
      })
    })
  }

  // One card at a time, oldest first: the step the run is waiting on.
  const item = visible[0]
  if (!item) return null
  const armed = now - (shownAt.current.get(item.id) ?? now) >= ARM_MS
  const tabId = item.ask.tabId

  // A hand-off: the run waits while the user does a login, CAPTCHA or code.
  if (item.ask.kind === 'handoff') {
    return (
      <div className="mx-3 mt-2 rounded-lg border border-border/50 bg-card p-4 shadow-sm">
        <div className="flex items-start gap-3">
          <Hand className="h-5 w-5 shrink-0 text-[var(--accent-blue)]" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-sm">Action required</p>
            <p className="mt-1 text-foreground text-sm">{item.ask.title}</p>
            <p className="mt-1 whitespace-pre-wrap break-all text-muted-foreground text-xs">
              {item.ask.detail}
            </p>
            <p className="mt-1 text-muted-foreground text-xs">
              Complete this step in the tab, then click Done. The task resumes
              automatically.
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {tabId !== undefined && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void showTab(tabId)}
            >
              Show tab
            </Button>
          )}
          <Button
            size="sm"
            disabled={!armed}
            onClick={() => answer(item, 'once')}
          >
            Done
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!armed}
            onClick={() => answer(item, 'deny')}
          >
            Stop
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-3 mt-2 rounded-lg border border-border/50 bg-card p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 shrink-0 text-[var(--accent-blue)]" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm">{heading}</p>
          <p className="mt-1 text-muted-foreground text-xs">{item.ask.title}</p>
          <pre className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] text-foreground">
            {item.ask.detail}
          </pre>
          {visible.length > 1 && (
            <p className="mt-1 text-muted-foreground text-xs">
              {visible.length - 1} more pending
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!armed}
          onClick={() => answer(item, 'once')}
        >
          Allow once
        </Button>
        {item.taskWide && (
          <Button
            size="sm"
            variant="outline"
            disabled={!armed}
            onClick={() => answer(item, 'task')}
          >
            {taskButtonLabel(item)}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={!armed}
          onClick={() => answer(item, 'deny')}
        >
          Deny
        </Button>
      </div>
    </div>
  )
}
