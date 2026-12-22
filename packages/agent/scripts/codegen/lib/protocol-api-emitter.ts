import { domainToKebab } from './naming'
import type { ProtocolDomain } from './protocol-parser'

export function emitProtocolApiFile(domains: ProtocolDomain[]): string {
  const lines: string[] = []

  const sorted = [...domains].sort((a, b) => {
    const aPath = domainToKebab(a.domain)
    const bPath = domainToKebab(b.domain)
    if (aPath < bPath) return -1
    if (aPath > bPath) return 1
    return 0
  })

  lines.push('// ── AUTO-GENERATED from CDP protocol. DO NOT EDIT. ──')
  lines.push('')

  for (const domain of sorted) {
    const kebab = domainToKebab(domain.domain)
    lines.push(
      `import type { ${domain.domain}Api } from './domain-apis/${kebab}'`,
    )
  }

  lines.push('')
  lines.push('export interface ProtocolApi {')

  for (const domain of domains) {
    lines.push(`  readonly ${domain.domain}: ${domain.domain}Api`)
  }

  lines.push('}')
  lines.push('')

  return lines.join('\n')
}

export function emitCreateApiFile(domains: ProtocolDomain[]): string {
  const lines: string[] = []

  lines.push('// ── AUTO-GENERATED from CDP protocol. DO NOT EDIT. ──')
  lines.push('')
  lines.push("import type { ProtocolApi } from './protocol-api'")
  lines.push('')
  lines.push('export type RawSend = (')
  lines.push('  method: string,')
  lines.push('  params?: Record<string, unknown>,')
  lines.push(') => Promise<unknown>')
  lines.push('')
  lines.push('export type RawOn = (')
  lines.push('  event: string,')
  lines.push('  handler: (params: unknown) => void,')
  lines.push(') => () => void')
  lines.push('')
  lines.push(...DOMAIN_PROXY_SOURCE)
  lines.push('')
  lines.push(
    'export function createProtocolApi(send: RawSend, on: RawOn): ProtocolApi {',
  )
  lines.push('  return Object.assign(new CdpProtocolApi(), {')

  for (const domain of domains) {
    lines.push(
      `    ${domain.domain}: createDomainProxy('${domain.domain}', send, on),`,
    )
  }

  lines.push('  }) as unknown as ProtocolApi')
  lines.push('}')
  lines.push('')

  return lines.join('\n')
}

/**
 * The emitted domain proxy. Sumo: a domain answers only command
 * names. The keys JavaScript reads by itself (`then` for await, `toJSON` for
 * JSON.stringify, the coercion and inspection keys, symbols) return
 * undefined, and params that are not an object are refused before anything
 * is sent. Answering `toJSON` sent one broken `<Domain>.toJSON` command per
 * domain whenever something holding the CDP client was turned into JSON; the
 * browser never answered, and the 64 timeouts ended the server.
 */
const DOMAIN_PROXY_SOURCE = [
  '/**',
  ' * Keys a domain never answers with a command: the ones JavaScript reads by',
  ' * itself (await reads `then`, JSON.stringify reads `toJSON`, coercion and',
  ' * logging read the rest). Sending them as commands got no answer from the',
  ' * browser.',
  ' */',
  'const NOT_COMMANDS = new Set([',
  "  'then',",
  "  'catch',",
  "  'finally',",
  "  'toJSON',",
  "  'toString',",
  "  'toLocaleString',",
  "  'valueOf',",
  "  'constructor',",
  "  'inspect',",
  '])',
  '',
  'function describeParams(params: unknown): string {',
  "  if (params === null) return 'null'",
  "  return Array.isArray(params) ? 'an array' : typeof params",
  '}',
  '',
  'function createDomainProxy(domain: string, send: RawSend, on: RawOn): unknown {',
  '  return new Proxy(Object.create(null), {',
  '    get(_, method: string | symbol) {',
  "      if (typeof method === 'symbol' || NOT_COMMANDS.has(method)) {",
  '        return undefined',
  '      }',
  "      if (method === 'on') {",
  '        return (event: string, handler: (params: unknown) => void) =>',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: emitting template literal source code
  '          on(`${domain}.${event}`, handler)',
  '      }',
  '      return (params?: Record<string, unknown>) => {',
  '        if (',
  '          params !== undefined &&',
  "          (typeof params !== 'object' ||",
  '            params === null ||',
  '            Array.isArray(params))',
  '        ) {',
  '          throw new TypeError(',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: emitting template literal source code
  '            `${domain}.${method}: params must be an object, not ${describeParams(params)}`,',
  '          )',
  '        }',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: emitting template literal source code
  '        return send(`${domain}.${method}`, params)',
  '      }',
  '    },',
  '  })',
  '}',
  '',
  '/** The domains object has a class, so it reads as the SDK object it is, never as data. */',
  'class CdpProtocolApi {}',
]
