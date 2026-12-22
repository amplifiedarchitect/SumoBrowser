import type { AnchorHTMLAttributes, FC } from 'react'
import { toast } from 'sonner'
import {
  MessageResponse,
  type MessageResponseProps,
} from '@/components/ai-elements/message'
import { useAdvancedSettings } from '@/lib/advanced-settings/advancedSettingsStorage'
import {
  browserOpenLocalLinkDeps,
  openLocalLink,
} from '@/lib/sumo/open-local-link'
import { cn } from '@/lib/utils'
import {
  FILE_LINK_REHYPE_PLUGINS,
  localPathFromHref,
} from './file-links.helpers'

const LINK_CLASS = 'wrap-anywhere font-medium text-primary underline'

const FileLinkAnchor: FC<
  AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }
> = ({ href, children, className, node: _node, ...props }) => {
  const localPath = localPathFromHref(href)
  if (localPath === null) {
    return (
      <a
        {...props}
        href={href}
        target="_blank"
        rel="noreferrer"
        className={cn(LINK_CLASS, className)}
        data-streamdown="link"
      >
        {children}
      </a>
    )
  }
  return (
    <button
      type="button"
      className={cn(LINK_CLASS, 'appearance-none text-left', className)}
      title={`Open ${localPath}`}
      data-streamdown="link"
      onClick={async () => {
        const result = await openLocalLink(
          localPath,
          await browserOpenLocalLinkDeps(),
        )
        if (!result.ok) toast.error(result.error)
      }}
    >
      {children}
    </button>
  )
}

/**
 * Sumo: an agent reply that renders local file paths as links that open the
 * file (a page, picture, PDF or text file in a tab, anything
 * else in the file manager). On by default; Advanced Settings > "Enable file
 * links" off gives the plain MessageResponse with Streamdown's link handling.
 */
export const FileLinkMessageResponse: FC<MessageResponseProps> = (props) => {
  const { settings } = useAdvancedSettings()
  if (!settings.fileLinks) return <MessageResponse {...props} />
  return (
    <MessageResponse
      key="file-links"
      rehypePlugins={FILE_LINK_REHYPE_PLUGINS}
      components={{ a: FileLinkAnchor }}
      {...props}
    />
  )
}
