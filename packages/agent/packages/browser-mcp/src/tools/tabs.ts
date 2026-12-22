import { z } from 'zod/v4'
import { defineTool, errorResult, loadFailure, textResult } from './framework'

export const tabs = defineTool({
  name: 'tabs',
  description:
    'Manage browser tabs. `list` returns every open page, `active` shows the current front page, `new` opens a fresh page, and `close` closes a page. A task works in the tab it was sent from: go there with `navigate`. Use `new` only when the task needs a second page open at the same time.',
  input: z
    .object({
      action: z.enum(['list', 'active', 'new', 'close']).default('list'),
      url: z
        .string()
        .optional()
        .describe('URL for action="new" (defaults to about:blank).'),
      background: z
        .boolean()
        .default(true)
        .describe('Open without stealing focus for action="new".'),
      page: z.number().int().optional().describe('Page id for action="close".'),
    })
    .strict(),
  annotations: {
    title: 'Manage tabs',
    destructiveHint: true,
    openWorldHint: true,
  },
  handler: async (args, ctx) => {
    switch (args.action) {
      case 'list': {
        const pages = await ctx.session.pages.list()
        const lines = pages.map(formatPageLine)
        return textResult(lines.join('\n') || '(no open pages)', {
          pages: pages.map((p) => ({
            page: p.pageId,
            url: p.url,
            title: p.title,
          })),
        })
      }
      case 'active': {
        const page = await ctx.session.pages.getActive()
        if (!page) {
          return errorResult('tabs active: no active page found.')
        }
        return textResult(`Active page: ${formatPageLine(page)}`, {
          action: 'active',
          page,
        })
      }
      case 'new': {
        const page = await ctx.session.pages.newPage(
          args.url ?? 'about:blank',
          {
            background: args.background,
            windowId: ctx.defaultWindowId,
            tabGroupId: ctx.defaultTabGroupId,
          },
        )
        const failed = args.url ? await loadFailure(ctx, page) : undefined
        if (failed) {
          return errorResult(
            `opened page ${page}, but it did not load: ${failed}. The site is down or the address is wrong: close page ${page} and try another site.`,
          )
        }
        // A phone run works in one page (phone-cdp.ts): the new address loaded in the run's page.
        const info = ctx.session.pages.getInfo(page)
        const same = info
          ? (await ctx.session.pages.list()).find(
              (p) => p.pageId !== page && p.targetId === info.targetId,
            )
          : undefined
        if (same) {
          return textResult(
            `opened page ${page}. A phone shows one page: it loaded in page ${same.pageId}, which is the same page now (do not close page ${same.pageId}; go back with navigate when needed).`,
            { page },
          )
        }
        return textResult(`opened page ${page}`, { page })
      }
      case 'close': {
        if (args.page === undefined) {
          return errorResult('tabs close: page is required.')
        }
        await ctx.session.pages.close(args.page)
        return textResult(`closed page ${args.page}`, { page: args.page })
      }
      default:
        return errorResult('tabs: unsupported action.')
    }
  },
})

function formatPageLine(page: { pageId: number; url: string; title?: string }) {
  return `[${page.pageId}] ${page.url}${page.title ? ` (${page.title})` : ''}`
}
