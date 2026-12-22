import type {
  GetStatusResult,
  SetSiteEnabledResult,
  SetSiteProtectionResult,
  SiteStatus,
} from '@sumo/cdp-protocol/domains/shields'
import { z } from 'zod/v4'
import {
  defineTool,
  errorResult,
  type ToolContext,
  textResult,
} from './framework'
import { wrapUntrusted } from './trust-boundary'

/** Sumo Shields: the address-bar Shields button's count, its per-site switch and the site's protections. */

const pageArg = z
  .number()
  .int()
  .optional()
  .describe('Page id; defaults to the active page. Omit when url is given.')
const urlArg = z
  .string()
  .min(1)
  .optional()
  .describe('A site (URL or host) instead of a page.')

export const sumo_shields_status = defineTool({
  name: 'sumo_shields_status',
  description:
    "Sumo Shields (built-in ad, tracker, fingerprinting and third-party cookie blocking, and HTTPS upgrades) for a page or site: whether Shields are on for the site, whether that is the site's own setting or the global switch, which protections are on, and for a page how many requests were blocked and from which hosts. Use it to check a page rendered with Shields up, or to find out whether Shields may be breaking a site.",
  input: z.object({ page: pageArg, url: urlArg }).strict(),
  annotations: {
    title: 'Sumo Shields status',
    readOnlyHint: true,
  },
  handler: async (args, ctx) => {
    const target = await resolveTarget(args, ctx)
    if ('error' in target)
      return errorResult(`sumo_shields_status: ${target.error}`)
    const { status } = (await ctx.session.cdp(
      'Shields.getStatus',
      target.params,
    )) as GetStatusResult
    return textResult(formatStatus(status), { status })
  },
})

export const sumo_shields_set = defineTool({
  name: 'sumo_shields_set',
  description:
    'Turn Sumo Shields on or off for one site, remembered like the address-bar switch, or with protection only one of its protections (ads = trackers & ads, fingerprinting, cookies = third-party cookies, https = HTTPS upgrade). With a page, the page reloads so the change applies now (reload: false to skip). Use it only when Shields break a site the task needs, turn off the one protection that breaks it, and turn it back on when done.',
  input: z
    .object({
      enabled: z
        .boolean()
        .describe('true = Shields (or the protection) on for the site.'),
      protection: z
        .enum(['ads', 'fingerprinting', 'cookies', 'https'])
        .optional()
        .describe('Only this protection; omit for Shields as a whole.'),
      page: pageArg,
      url: urlArg,
      reload: z
        .boolean()
        .optional()
        .describe('Reload the page so the change applies now. Default true.'),
    })
    .strict(),
  annotations: {
    title: 'Set Sumo Shields for a site',
    destructiveHint: false,
    idempotentHint: true,
  },
  handler: async (args, ctx) => {
    const target = await resolveTarget(args, ctx)
    if ('error' in target)
      return errorResult(`sumo_shields_set: ${target.error}`)
    const params = {
      ...target.params,
      enabled: args.enabled,
      ...(args.reload !== undefined && { reload: args.reload }),
    }
    const { status } = (
      args.protection
        ? await ctx.session.cdp('Shields.setSiteProtection', {
            ...params,
            protection: args.protection,
          })
        : await ctx.session.cdp('Shields.setSiteEnabled', params)
    ) as SetSiteEnabledResult | SetSiteProtectionResult
    return textResult(formatStatus(status), { status })
  },
})

async function resolveTarget(
  args: { page?: number; url?: string },
  ctx: ToolContext,
): Promise<
  { params: { targetId: string } | { url: string } } | { error: string }
> {
  if (args.page !== undefined && args.url !== undefined) {
    return { error: 'give page or url, not both.' }
  }
  if (args.url !== undefined) return { params: { url: args.url } }
  if (args.page === undefined) {
    const active = await ctx.session.pages.getActive()
    if (!active) return { error: 'no active page found.' }
    return { params: { targetId: active.targetId } }
  }
  let info = ctx.session.pages.getInfo(args.page)
  if (!info) {
    await ctx.session.pages.list()
    info = ctx.session.pages.getInfo(args.page)
  }
  if (!info) return { error: `unknown page ${args.page}. List pages first.` }
  return { params: { targetId: info.targetId } }
}

function formatStatus(status: SiteStatus): string {
  const source = status.siteOverride ? 'site setting' : 'global switch'
  const lines = [
    `Shields ${status.enabled ? 'on' : 'off'} for ${status.host} (${source}; global switch ${status.globalEnabled ? 'on' : 'off'})`,
  ]
  const p = status.protections
  if (p) {
    lines.push(
      `Protections: ads ${onOff(p.ads)}, fingerprinting ${onOff(p.fingerprinting)}, third-party cookies blocked ${onOff(p.cookies)}, HTTPS upgrade ${onOff(p.https)}`,
    )
  }
  if (status.blockedCount !== undefined) {
    lines.push(`Blocked on this page: ${status.blockedCount}`)
  }
  const hosts = status.blockedHosts ?? []
  if (hosts.length === 0) return lines.join('\n')
  const list = hosts.map((h) => `- ${h.host}: ${h.count}`).join('\n')
  return `${lines.join('\n')}\n${wrapUntrusted(`Blocked hosts:\n${list}`, 'shields')}`
}

function onOff(on: boolean): string {
  return on ? 'on' : 'off'
}
