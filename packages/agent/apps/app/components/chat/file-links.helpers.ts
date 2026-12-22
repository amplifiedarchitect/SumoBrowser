/**
 * Sumo chat file links: local paths the agent writes as markdown links
 * (file:// URLs, Windows drive paths, absolute POSIX paths, and relative
 * paths to a file, read against the working folder) become buttons that open
 * the file. A Windows, WSL or file:// path written as inline
 * code becomes such a link too.
 *
 * rehype-sanitize drops `file:` and `C:` hrefs, so a rehype pass ahead of it
 * moves the path into a fragment-only href that survives sanitizing and the
 * URL transform; the link component decodes it again.
 */

import { isNetworkPath } from '@sumo/shared/paths/network-path'
import { defaultRehypePlugins, type StreamdownProps } from 'streamdown'

const LOCAL_PATH_RE = /^(file:\/\/|[a-zA-Z]:[\\/]|\/[^/])/
/** game.html, ./out/x.png, out\\notes.md: no scheme, ends in a file name. */
const RELATIVE_FILE_RE = new RegExp(
  '^(?![a-zA-Z][a-zA-Z0-9+.-]*:)(?![#?/\\\\])[^\\s?#]*\\.(' +
    'html?|svg|png|jpe?g|gif|webp|bmp|ico|avif|pdf|txt|md|markdown|json|csv|' +
    'log|xml|ya?ml|toml|ini|js|mjs|ts|tsx|jsx|py|css|sh|ps1|bat|zip|7z|mp4|' +
    'webm|mp3|wav|ogg|docx?|xlsx?|pptx?|blend|glb|gltf|obj|fbx|wasm|exe|msi' +
    ')$',
  'i',
)
/** A path written as inline code: a drive path, a WSL path or a file URL. */
const CODE_PATH_RE =
  /^(file:\/\/\S+|[a-zA-Z]:[\\/][^<>"|?*\n]+|\/mnt\/[a-zA-Z]\/[^\n]+)$/
const LOCAL_LINK_PREFIX = '#sumo-local-path='

/** The filesystem path an href points at, or null for web links. */
export function toLocalPath(href: string): string | null {
  if (RELATIVE_FILE_RE.test(href)) return href
  if (!LOCAL_PATH_RE.test(href)) return null
  if (!href.startsWith('file://')) return href
  const raw = href.slice('file://'.length)
  let path = raw
  try {
    path = decodeURIComponent(raw)
  } catch {
    // Keep the undecoded path.
  }
  // file:///C:/x -> C:/x on Windows.
  if (isNetworkPath(path)) return null
  return /^\/[a-zA-Z]:[\\/]/.test(path) ? path.slice(1) : path
}

/** The path carried by a rewritten local link, or null. */
export function localPathFromHref(href: string | undefined): string | null {
  if (!href?.startsWith(LOCAL_LINK_PREFIX)) return null
  try {
    return decodeURIComponent(href.slice(LOCAL_LINK_PREFIX.length))
  } catch {
    return null
  }
}

interface HastNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function localHref(path: string): string {
  return `${LOCAL_LINK_PREFIX}${encodeURIComponent(path)}`
}

/** The path an inline code element holds, or null. */
function codePath(node: HastNode): string | null {
  if (node.tagName !== 'code' || node.children?.length !== 1) return null
  const text = (node.children[0] as { type: string; value?: string }).value
  if (node.children[0].type !== 'text' || !text) return null
  const trimmed = text.trim()
  if (!CODE_PATH_RE.test(trimmed)) return null
  return toLocalPath(trimmed)
}

function rewriteLocalLinks(node: HastNode, inLinkOrPre = false): void {
  const href = node.properties?.href
  if (node.tagName === 'a' && typeof href === 'string') {
    const path = toLocalPath(href)
    if (path !== null && node.properties) {
      node.properties.href = localHref(path)
    }
  }
  const skip = inLinkOrPre || node.tagName === 'a' || node.tagName === 'pre'
  const children = node.children ?? []
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    const path = skip ? null : codePath(child)
    if (path !== null) {
      children[i] = {
        type: 'element',
        tagName: 'a',
        properties: { href: localHref(path) },
        children: [child],
      }
      continue
    }
    rewriteLocalLinks(child, skip)
  }
}

/** Rehype plugin; must run before rehype-sanitize. */
function rehypeLocalFileLinks() {
  return (tree: HastNode) => rewriteLocalLinks(tree)
}

type RehypePlugin = NonNullable<StreamdownProps['rehypePlugins']>[number]

const { raw, sanitize, harden, ...otherRehypePlugins } = defaultRehypePlugins

/** Streamdown's default rehype pipeline with the local-link pass before sanitize. */
export const FILE_LINK_REHYPE_PLUGINS = [
  raw,
  rehypeLocalFileLinks,
  sanitize,
  harden,
  ...Object.values(otherRehypePlugins),
].filter((plugin): plugin is RehypePlugin => plugin !== undefined)
