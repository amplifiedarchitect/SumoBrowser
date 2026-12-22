import { describe, expect, it } from 'bun:test'
import { type OpenLocalLinkDeps, openLocalLink } from './open-local-link'

function deps(
  respond: (body: Record<string, unknown>) => Response | Promise<Response>,
  revealed: string[] = [],
  revealFails = false,
): OpenLocalLinkDeps {
  return {
    serverUrl: async () => 'http://127.0.0.1:9100',
    workingFolder: async () => 'C:\\work',
    windowId: async () => 4,
    reveal: async (path) => {
      if (revealFails) throw new Error('gone')
      revealed.push(path)
    },
    fetch: async (_url, init) => respond(JSON.parse(String(init.body))),
  }
}

describe('openLocalLink (bug list B1)', () => {
  it('sends the path, working folder and window; a tab needs nothing more', async () => {
    let sent: Record<string, unknown> = {}
    const result = await openLocalLink(
      'game.html',
      deps((body) => {
        sent = body
        return Response.json({ opened: 'tab', path: 'C:\\work\\game.html' })
      }),
    )
    expect(sent).toEqual({ path: 'game.html', base: 'C:\\work', windowId: 4 })
    expect(result).toEqual({
      ok: true,
      opened: 'tab',
      path: 'C:\\work\\game.html',
    })
  })

  it('reveals a file a tab cannot show', async () => {
    const revealed: string[] = []
    const result = await openLocalLink(
      'C:\\work\\build.zip',
      deps(
        () => Response.json({ opened: 'reveal', path: 'C:\\work\\build.zip' }),
        revealed,
      ),
    )
    expect(result.ok).toBe(true)
    expect(revealed).toEqual(['C:\\work\\build.zip'])
  })

  it('returns the server words for a missing file', async () => {
    const result = await openLocalLink(
      'C:\\gone.pdf',
      deps(() =>
        Response.json(
          { error: "Sumo can't find C:\\gone.pdf." },
          { status: 404 },
        ),
      ),
    )
    expect(result).toEqual({
      ok: false,
      error: "Sumo can't find C:\\gone.pdf.",
    })
  })

  it('with the server down, still reveals an absolute path, or says why', async () => {
    const revealed: string[] = []
    const down = deps(() => {
      throw new Error('refused')
    }, revealed)
    expect((await openLocalLink('C:\\x.txt', down)).ok).toBe(true)
    expect(revealed).toEqual(['C:\\x.txt'])
    const relative = await openLocalLink('x.txt', down)
    expect(relative.ok).toBe(false)
  })

  it('says so when the file manager cannot show it', async () => {
    const result = await openLocalLink(
      'C:\\a.zip',
      deps(
        () => Response.json({ opened: 'reveal', path: 'C:\\a.zip' }),
        [],
        true,
      ),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('file manager')
  })
})
