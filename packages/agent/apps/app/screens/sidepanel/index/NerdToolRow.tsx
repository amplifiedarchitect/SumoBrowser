import { ChevronDownIcon } from 'lucide-react'
import { type FC, type ReactNode, useEffect, useState } from 'react'
import { CodeBlock } from '@/components/ai-elements/code-block'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import type { ToolInvocationInfo } from './getMessageSegments'
import { toolOutputView, toolScript, toolSummary } from './nerd-tool.helpers'
import {
  durationText,
  type StepMeta,
  stepText,
  type ToolMeta,
} from './reply-meta'

/** The time now, ticking each second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

const Section: FC<{ title: string; children: ReactNode }> = ({
  title,
  children,
}) => (
  <div className="space-y-1">
    <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
      {title}
    </h4>
    {children}
  </div>
)

export interface NerdToolRowProps {
  tool: ToolInvocationInfo
  name: string
  statusIcon: ReactNode
  /** Its timing from the reply's metadata. */
  meta?: ToolMeta
  /** The step it was called in. */
  step?: StepMeta
  /** Running now: its row stays open and its time counts up. */
  running: boolean
}

/**
 * Sumo Nerd mode: one tool call, whole. The row: status, name, its input in
 * one line, its time. Open (by click, or by itself while it runs): the step's
 * model time and tokens, the input or script, and the output: text, the
 * screenshot scaled to fit (never cropped), or anything else as JSON.
 */
export const NerdToolRow: FC<NerdToolRowProps> = ({
  tool,
  name,
  statusIcon,
  meta,
  step,
  running,
}) => {
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? running
  const now = useNow(running)
  const elapsed =
    meta?.ms ?? (running && meta?.at !== undefined ? now - meta.at : undefined)
  const script = toolScript(tool.input)
  const view = toolOutputView(tool.output)
  const hasOutput =
    view.texts.length > 0 || view.images.length > 0 || view.other !== undefined

  return (
    <Collapsible
      open={open}
      onOpenChange={setChosen}
      className="rounded-md border border-border/60"
    >
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm">
        {statusIcon}
        <span className="shrink-0 text-foreground">{name}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
          {toolSummary(tool.input)}
        </span>
        {elapsed !== undefined && (
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {durationText(elapsed)}
          </span>
        )}
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 border-border/60 border-t p-2">
        {meta?.step !== undefined && (
          <p className="text-muted-foreground text-xs tabular-nums">
            {stepText(meta.step, step)}
          </p>
        )}
        <Section title={script ? 'Script' : 'Input'}>
          <CodeBlock
            code={script ?? JSON.stringify(tool.input, null, 2)}
            language={script ? 'javascript' : 'json'}
          />
        </Section>
        {tool.errorText && (
          <Section title="Error">
            <pre className="whitespace-pre-wrap rounded-md bg-destructive/10 p-2 text-destructive text-xs">
              {tool.errorText}
            </pre>
          </Section>
        )}
        {hasOutput && (
          <Section title={view.isError ? 'Error' : 'Output'}>
            {view.texts.map((text, i) => (
              <pre
                // biome-ignore lint/suspicious/noArrayIndexKey: output parts have no ids
                key={i}
                className="max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-muted/50 p-2 text-xs"
              >
                {text}
              </pre>
            ))}
            {view.images.map((src, i) => (
              <img
                // biome-ignore lint/suspicious/noArrayIndexKey: output parts have no ids
                key={i}
                src={src}
                alt={`${name} output`}
                className="max-h-48 w-auto max-w-full rounded-md border object-contain"
              />
            ))}
            {view.other !== undefined && (
              <CodeBlock
                code={JSON.stringify(view.other, null, 2)}
                language="json"
              />
            )}
          </Section>
        )}
        {running && !hasOutput && (
          <p className="text-muted-foreground text-xs">Running…</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
