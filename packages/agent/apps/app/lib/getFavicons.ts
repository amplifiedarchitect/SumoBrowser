/**
 * Sumo: an icon from the browser's own favicon cache (MV3 `_favicon`, needs the
 * "favicon" permission). Upstream asked Google's s2 service, which sent the
 * user's top sites to Google on every new tab.
 *
 * @public
 */
export function localFaviconUrl(pageUrl: string, size: number): string {
  const url = new URL(chrome.runtime.getURL('/_favicon/'))
  url.searchParams.set('pageUrl', pageUrl)
  url.searchParams.set('size', String(size))
  return url.toString()
}

/**
 * @public
 */
export const getFavicons = (host: string) =>
  localFaviconUrl(`https://${host}`, 28)
