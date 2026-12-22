import type {
  GetStatusResult,
  NewCircuitForSiteResult,
  OpenWindowResult,
  Status,
} from '@sumo/cdp-protocol/domains/tor'
import { z } from 'zod/v4'
import { defineTool, errorResult, textResult } from './framework'

/** Sumo Tor windows: pages that go through the Tor network. */

const POLL_MS = 1_000
const DEFAULT_TIMEOUT_S = 90

export const sumo_tor_open = defineTool({
  name: 'sumo_tor_open',
  description:
    'Open a page in a Sumo Tor window: its traffic goes through the Tor network (hidden IP, .onion sites work), nothing is saved after the window closes. Sumo starts Tor when needed; by default the tool waits until Tor is connected (about 5-30 s, up to timeoutSec) and returns the new page id to use with the other browser tools.',
  input: z
    .object({
      url: z
        .string()
        .min(1)
        .optional()
        .describe('Page to open; the new tab page if omitted.'),
      waitForConnected: z
        .boolean()
        .default(true)
        .describe('Wait until Tor is connected. Default true.'),
      timeoutSec: z
        .number()
        .int()
        .positive()
        .max(300)
        .default(DEFAULT_TIMEOUT_S)
        .describe('How long to wait for Tor. Default 90.'),
    })
    .strict(),
  annotations: {
    title: 'Open a Tor window',
    openWorldHint: true,
  },
  handler: async (args, ctx) => {
    const opened = (await ctx.session.cdp('Tor.openWindow', {
      ...(args.url !== undefined && { url: args.url }),
    })) as OpenWindowResult
    let status = opened.status
    const deadline = Date.now() + args.timeoutSec * 1000
    while (
      args.waitForConnected &&
      status.state !== 'ready' &&
      status.state !== 'failed' &&
      Date.now() < deadline
    ) {
      if (ctx.signal?.aborted) break
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      status = ((await ctx.session.cdp('Tor.getStatus', {})) as GetStatusResult)
        .status
    }
    const pages = await ctx.session.pages.list()
    const page = pages.find((p) => p.targetId === opened.targetId)?.pageId
    if (status.state === 'failed') {
      return errorResult(
        `sumo_tor_open: could not connect to Tor${status.error ? `: ${status.error}` : ''}.`,
      )
    }
    return textResult(formatOpened(page, status, args.waitForConnected), {
      page,
      targetId: opened.targetId,
      status,
    })
  },
})

export const sumo_tor_new_circuit = defineTool({
  name: 'sumo_tor_new_circuit',
  description:
    'In a Sumo Tor window: "New Tor connection for this site". Closes the Tor circuits of the page\'s site and reloads the page, which then goes out through a new circuit and exit (a different IP). Each site already has its own circuits; this only changes the page\'s site.',
  input: z
    .object({
      page: z.number().int().describe('Page id of a tab in a Tor window.'),
    })
    .strict(),
  annotations: {
    title: 'New Tor connection for this site',
    openWorldHint: true,
  },
  handler: async (args, ctx) => {
    let info = ctx.session.pages.getInfo(args.page)
    if (!info) {
      await ctx.session.pages.list()
      info = ctx.session.pages.getInfo(args.page)
    }
    if (!info) {
      return errorResult(
        `sumo_tor_new_circuit: unknown page ${args.page}. List pages first.`,
      )
    }
    const { status } = (await ctx.session.cdp('Tor.newCircuitForSite', {
      targetId: info.targetId,
    })) as NewCircuitForSiteResult
    return textResult(
      `New Tor connection for page ${args.page}'s site; the page is reloading.`,
      { page: args.page, status },
    )
  },
})

function formatOpened(
  page: number | undefined,
  status: Status,
  waited: boolean,
): string {
  const where = page !== undefined ? `page ${page}` : 'a Tor window'
  if (status.state === 'ready') return `Opened ${where}; Tor is connected.`
  const progress = `Tor is connecting (${status.progress}%)`
  return waited
    ? `Opened ${where}; ${progress} and did not finish in time. Pages load once it does.`
    : `Opened ${where}; ${progress}. Pages load once it is connected.`
}
