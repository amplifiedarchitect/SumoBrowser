/**
 * Client-side OAuth Device Code flow.
 * Used for GitHub Copilot. The extension makes requests using Chrome's network stack which bypasses
 * TLS fingerprint-based WAF detection.
 */

export interface ClientAuthConfig {
  deviceCodeEndpoint: string
  tokenEndpoint: string
  clientId: string
  scopes: string
}

export interface DeviceCodeData {
  device_code: string
  user_code: string
  verification_uri: string
  verification_uri_complete?: string
  expires_in: number
  interval: number
}

export interface TokenResult {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

export async function requestDeviceCode(
  auth: ClientAuthConfig,
): Promise<DeviceCodeData> {
  const res = await authFetch(auth.deviceCodeEndpoint, {
    client_id: auth.clientId,
    scope: auth.scopes,
  })

  // WAF captcha detected — open the site for user to solve, then retry
  const ct = res.headers.get('content-type') ?? ''
  if (!ct.includes('application/json')) {
    const baseUrl = new URL(auth.deviceCodeEndpoint).origin
    window.open(baseUrl, '_blank')
    throw new Error(
      'Please complete the verification in the opened tab, then click USE again.',
    )
  }
  if (!res.ok) throw new Error(`Device code request failed: ${res.status}`)

  const deviceData = (await res.json()) as DeviceCodeData
  if (!deviceData.device_code || !deviceData.user_code) {
    throw new Error('Invalid device code response')
  }

  return deviceData
}

export function startTokenPolling(
  auth: ClientAuthConfig,
  deviceData: DeviceCodeData,
  onToken: (token: TokenResult) => void,
): void {
  let interval = deviceData.interval
  const deadline = Date.now() + deviceData.expires_in * 1000
  const safetyMargin = 3

  const poll = async () => {
    if (Date.now() > deadline) return

    const params: Record<string, string> = {
      client_id: auth.clientId,
      device_code: deviceData.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }

    try {
      const res = await authFetch(auth.tokenEndpoint, params)

      // WAF returned HTML — retry later
      const ct = res.headers.get('content-type') ?? ''
      if (!ct.includes('application/json')) {
        setTimeout(poll, (interval + safetyMargin) * 1000)
        return
      }

      const data = (await res.json()) as {
        access_token?: string
        refresh_token?: string
        expires_in?: number
        error?: string
        interval?: number
      }

      if (data.access_token) {
        onToken({
          accessToken: data.access_token,
          refreshToken: data.refresh_token ?? '',
          expiresIn: data.expires_in ?? 0,
        })
        return
      }

      if (data.error === 'authorization_pending') {
        setTimeout(poll, (interval + safetyMargin) * 1000)
        return
      }
      if (data.error === 'slow_down') {
        interval = (data.interval ?? interval) + 5
        setTimeout(poll, (interval + safetyMargin) * 1000)
        return
      }
    } catch {
      setTimeout(poll, (interval + safetyMargin) * 1000)
    }
  }

  setTimeout(poll, (interval + safetyMargin) * 1000)
}

function authFetch(
  endpoint: string,
  params: Record<string, string>,
): Promise<Response> {
  return fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(params),
  })
}
