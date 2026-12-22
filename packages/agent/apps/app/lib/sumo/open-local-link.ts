/**
 * Sumo: what a click on a file link in a reply does. The local
 * server opens a file a tab can show (POST /open-file); anything else, or a
 * folder, is shown in the file manager. A relative path is read against the
 * chat's working folder. A failure comes back as plain words for a toast,
 * never a silent click.
 */

export interface OpenLocalLinkDeps {
  serverUrl: () => Promise<string>
  workingFolder: () => Promise<string | undefined>
  windowId: () => Promise<number | undefined>
  reveal: (path: string) => Promise<void>
  fetch: (url: string, init: RequestInit) => Promise<Response>
}

export type OpenLocalLinkResult =
  | { ok: true; opened: 'tab' | 'reveal'; path: string }
  | { ok: false; error: string }

const ABSOLUTE = /^([a-zA-Z]:[\\/]|\/)/

export async function openLocalLink(
  path: string,
  deps: OpenLocalLinkDeps,
): Promise<OpenLocalLinkResult> {
  let response: Response
  try {
    response = await deps.fetch(`${await deps.serverUrl()}/open-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path,
        base: await deps.workingFolder(),
        windowId: await deps.windowId(),
      }),
    })
  } catch {
    // The server is not answering: an absolute path can still be shown.
    if (!ABSOLUTE.test(path)) {
      return { ok: false, error: `Sumo could not open ${path} right now.` }
    }
    return await revealOrSay(path, deps)
  }
  const body = (await response.json().catch(() => ({}))) as {
    opened?: 'tab' | 'reveal'
    path?: string
    error?: string
  }
  if (!response.ok || !body.opened || !body.path) {
    return { ok: false, error: body.error || `Sumo could not open ${path}.` }
  }
  if (body.opened === 'tab') return { ok: true, opened: 'tab', path: body.path }
  return await revealOrSay(body.path, deps)
}

async function revealOrSay(
  path: string,
  deps: OpenLocalLinkDeps,
): Promise<OpenLocalLinkResult> {
  try {
    await deps.reveal(path)
    return { ok: true, opened: 'reveal', path }
  } catch {
    return {
      ok: false,
      error: `Sumo could not show ${path} in the file manager. It may have been moved or deleted.`,
    }
  }
}

/** The real wiring: the local server, the selected folder, this window. */
export async function browserOpenLocalLinkDeps(): Promise<OpenLocalLinkDeps> {
  const [
    { getAgentServerUrl },
    { selectedWorkspaceStorage },
    { getSumoAdapter },
  ] = await Promise.all([
    import('@/lib/sumo/helpers'),
    import('@/lib/workspace/workspace-storage'),
    import('@/lib/sumo/adapter'),
  ])
  return {
    serverUrl: getAgentServerUrl,
    workingFolder: async () =>
      (await selectedWorkspaceStorage.getValue())?.path,
    windowId: async () => {
      try {
        return (await chrome.windows.getCurrent()).id
      } catch {
        return undefined
      }
    },
    reveal: (path) => getSumoAdapter().showItemInFolder(path),
    fetch: (...args) => fetch(...args),
  }
}
