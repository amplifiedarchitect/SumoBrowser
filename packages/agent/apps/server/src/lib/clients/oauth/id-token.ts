/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

export interface IdTokenCheck {
  issuer: string
  jwksEndpoint: string
  /** The client id the token must be for. */
  clientId: string
  /** What this sign-in sent, so an older token cannot be played back. */
  nonce: string
}

export interface Identity {
  subject: string
  email?: string
}

const CLOCK_SKEW_S = 60

/**
 * Who signed in, from an OpenID Connect ID token: signed by the provider, for
 * this client, for this very sign-in, and still valid. Throws when any of it
 * does not hold.
 */
export async function verifyIdToken(
  token: string,
  check: IdTokenCheck,
): Promise<Identity> {
  const [head, body, signature] = token.split('.')
  if (!head || !body || !signature) throw refused('it is not a signed token')
  const header = decodeJson(head)
  if (header.alg !== 'RS256') throw refused(`signed with ${header.alg}`)

  const response = await fetch(check.jwksEndpoint)
  if (!response.ok)
    throw refused(`signing keys are unavailable (${response.status})`)
  const { keys } = (await response.json()) as {
    keys: (JsonWebKey & { kid?: string })[]
  }
  const jwk = keys.find((key) => key.kid === header.kid)
  if (!jwk) throw refused('signed with an unknown key')
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, [
    'verify',
  ])
  const genuine = await crypto.subtle.verify(
    algorithm,
    key,
    Buffer.from(signature, 'base64url'),
    new TextEncoder().encode(`${head}.${body}`),
  )
  if (!genuine) throw refused('the signature is invalid')

  const claims = decodeJson(body)
  const now = Date.now() / 1000
  const audience = [claims.aud].flat()
  if (claims.iss !== check.issuer) throw refused('unexpected issuer')
  if (!audience.includes(check.clientId))
    throw refused('issued for another app')
  if (claims.nonce !== check.nonce) throw refused('for another sign-in')
  if (typeof claims.exp !== 'number' || claims.exp < now - CLOCK_SKEW_S) {
    throw refused('it has expired')
  }
  if (typeof claims.sub !== 'string' || !claims.sub) {
    throw refused('no account is specified')
  }
  return {
    subject: claims.sub,
    ...(typeof claims.email === 'string' && { email: claims.email }),
  }
}

function decodeJson(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
}

function refused(why: string): Error {
  return new Error(`The sign-in could not be verified: ${why}.`)
}
