// The assistant's page actions on a real browser (verify-agent-act.py starts it): dialogs,
// settling, covered clicks, nameless clickables, link URLs, check/drag/line breaks, focus
// emulation. Drives the real browser-mcp tools through executeTool, as the agent does.
// Args: CDP port, the test page's file:// URL.
import { dirname, resolve } from 'node:path'
const A = resolve(dirname(new URL(import.meta.url).pathname), '../../../agent/packages')
const { CdpBackend } = await import(`${A}/browser-core/src/backends/cdp`)
const { Browser } = await import(`${A}/browser-core/src/browser`)
const { executeTool } = await import(`${A}/browser-mcp/src/tools/framework`)
const { act } = await import(`${A}/browser-mcp/src/tools/act`)
const { tabs } = await import(`${A}/browser-mcp/src/tools/tabs`)
const { snapshot } = await import(`${A}/browser-mcp/src/tools/snapshot`)
const { evaluate } = await import(`${A}/browser-mcp/src/tools/evaluate`)

const port = Number(process.argv[2])
const PAGE = process.argv[3]
const cdp = new CdpBackend({ port })
await cdp.connect()
const session = new Browser(cdp).session
const ctx = { session }
let failures = 0

const text = (r: { content?: Array<{ type: string; text?: string }> }) =>
  (r.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n')
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
  if (!ok) failures++
}
const run = async (tool: unknown, args: Record<string, unknown>) => {
  const started = Date.now()
  const result = await executeTool(tool as never, args, ctx as never)
  return { out: text(result), ms: Date.now() - started }
}
const js = async (page: number, code: string) =>
  (await run(evaluate, { page, code: `return (${code})` })).out
const refFor = (snap: string, pattern: RegExp) => {
  const line = snap.split('\n').find((l) => pattern.test(l)) ?? ''
  return line.match(/ref=(e\d+)/)?.[1]
}

const opened = await run(tabs, { action: 'new', url: PAGE, background: true })
const page = Number((opened.out.match(/page (\d+)/) ?? opened.out.match(/\[(\d+)\]/))?.[1])
check('opens the test page in a background tab', page > 0, opened.out.slice(0, 120))
let snap = (await run(snapshot, { page })).out
console.log(snap.split('\n').slice(0, 40).join('\n'))

// Background tab speed (focus emulation): the page thinks it has focus.
check('agent tab runs focused (focus emulation)', (await js(page, 'document.hasFocus()')).includes('true'))

// Nameless clickables and link URLs in the snapshot.
check('nameless clickable shows its words', /Add to cart/.test(snap) && /Buy now/.test(snap))
check('links show where they go', /page2\.html/.test(snap) && /example\.com\/terms/.test(snap))

// Dialog: a click that opens confirm() returns at once.
const del = refFor(snap, /Delete item/)
const dialog = await run(act, { page, kind: 'click', ref: del })
check('a click that opens confirm() returns at once', /confirm dialog is open/.test(dialog.out) && dialog.ms < 15000, `${dialog.ms} ms: ${dialog.out.slice(0, 160)}`)
const blocked = await run(snapshot, { page })
check('other page tools say a dialog is open', /dialog is open/.test(blocked.out), blocked.out.slice(0, 100))
const accepted = await run(act, { page, kind: 'dialog_accept' })
check('dialog_accept answers it', /ok \(dialog_accept\)/.test(accepted.out), accepted.out.slice(0, 160))
check('the page went on after OK', (await js(page, "document.getElementById('out').textContent")).includes('deleted'))

// Settle: a late change shows in the act diff.
snap = (await run(snapshot, { page })).out
const late = await run(act, { page, kind: 'click', ref: refFor(snap, /Load later/) })
check('the diff waits for a late change', /Loaded result 42/.test(late.out), `${late.ms} ms: ${late.out.slice(-300)}`)

// Covered click: the cookie banner covers Buy.
snap = (await run(snapshot, { page })).out
const buy = await run(act, { page, kind: 'click', ref: refFor(snap, /button "Buy"/) })
const outNow = await js(page, "document.getElementById('out').textContent")
check('a covered click reaches its target and says so', outNow.includes('bought') && /cover/i.test(buy.out), `${outNow.trim().slice(-40)} | ${buy.out.slice(0, 200)}`)

// check() on a switch that is already on leaves it on.
snap = (await run(snapshot, { page })).out
await run(act, { page, kind: 'check', ref: refFor(snap, /switch "Wi-Fi"/) })
check('check leaves an on switch on', (await js(page, "document.getElementById('wifi').getAttribute('aria-checked')")).includes('true'))

// A line break is typed into the text, not sent as Enter.
snap = (await run(snapshot, { page })).out
await run(act, { page, kind: 'fill', ref: refFor(snap, /textbox "Message"/), value: 'line1\nline2' })
const sent = await js(page, "document.getElementById('sent').textContent + '|' + document.getElementById('msg').value.split(String.fromCharCode(10)).join('<NL>')")
check('a line break does not send the message', sent.includes('not sent') && sent.includes('line1<NL>line2'), sent.trim().slice(-80))

// Drag starts a real drag.
snap = (await run(snapshot, { page })).out
await run(act, { page, kind: 'drag', ref: refFor(snap, /Drag me/), targetRef: refFor(snap, /Drop here/) })
check('drag drops', (await js(page, "document.getElementById('dragged').textContent")).includes('dropped'))

// A click that navigates: the diff shows the new page.
snap = (await run(snapshot, { page })).out
const nav = await run(act, { page, kind: 'click', ref: refFor(snap, /link "Next page"/) })
check('a click that navigates reads the new page', /Second page arrived/.test(nav.out), `${nav.ms} ms`)

await run(tabs, { action: 'close', page })
console.log(failures ? `FAIL: ${failures}` : 'PASS: all')
process.exit(failures ? 1 : 0)
