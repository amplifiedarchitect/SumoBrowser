import { Loader2 } from 'lucide-react'
import { type FC, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { LinkLinked } from '@/lib/sumo/link'
import { cn } from '@/lib/utils'
import { describeLinked, linkedToast } from './sumo-link.helpers'
import { useLinkAssistant, useLinkByCode, useUnlink } from './sumo-link.hooks'

/** Enter code: links this computer to another one with the code that one shows. */
export const LinkBox: FC<{ onDone: () => void }> = ({ onDone }) => {
  const [code, setCode] = useState('')
  const link = useLinkByCode()
  const submit = () =>
    link.mutate(code.trim(), {
      onSuccess: (assistant) => {
        toast.success(linkedToast(assistant))
        onDone()
      },
      onError: (error) => toast.error(`Link failed: ${error.message}`),
    })
  return (
    <div className="space-y-4 rounded-lg border border-border p-4">
      <div className="space-y-2 text-sm">
        <p>
          Type the code the other computer shows. This computer then uses its
          assistant, and pairs no devices of its own.
        </p>
        <div className="flex items-center gap-2">
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && code.trim() && !link.isPending) submit()
            }}
            placeholder="K7QM-2XPD-9RTA"
            aria-label="Code"
            autoFocus
            spellCheck={false}
            autoComplete="off"
            disabled={link.isPending}
            className="h-8 max-w-[220px] font-mono uppercase"
            data-testid="sumo-link-enter-code"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={!code.trim() || link.isPending}
            onClick={submit}
          >
            {link.isPending && <Loader2 className="size-3.5 animate-spin" />}
            Link
          </Button>
        </div>
        {link.isPending && (
          <p className="text-muted-foreground text-xs">
            Finding the other computer over Tor. This can take a minute.
          </p>
        )}
      </div>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  )
}

/** Linked to another computer: what its assistant says, and Unlink. */
export const LinkedRow: FC<{ linked: LinkLinked }> = ({ linked }) => {
  const unlink = useUnlink()
  const assistant = useLinkAssistant(linked.reachable)
  const line = describeLinked(linked, assistant.data)
  return (
    <div className="flex items-center justify-between gap-4">
      <p
        className={cn(
          'flex items-center gap-2 text-sm',
          line.tone === 'ok' && 'text-green-600 dark:text-green-400',
          line.tone !== 'ok' && 'text-muted-foreground',
        )}
        data-testid="sumo-link-linked"
      >
        {line.tone === 'wait' && <Loader2 className="size-3.5 animate-spin" />}
        {line.text}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={unlink.isPending}
        onClick={() =>
          unlink.mutate(undefined, {
            onError: (error) => toast.error(`Unlink failed: ${error.message}`),
          })
        }
      >
        Unlink
      </Button>
    </div>
  )
}
