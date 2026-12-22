/**
 * True for a message from one of Sumo's own pages (panel, new tab, settings).
 * A content script runs inside a web page's process, so a message from one is
 * as trustworthy as the page: never let it start or steer the assistant.
 */
export function isExtensionPage(
  sender: { url?: string },
  extensionRoot: string = chrome.runtime.getURL(''),
): boolean {
  return sender.url?.startsWith(extensionRoot) === true
}
