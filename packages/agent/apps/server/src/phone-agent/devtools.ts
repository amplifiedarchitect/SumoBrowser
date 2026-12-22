/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * The phone's own browser, from its agent. Sumo for Android keeps its DevTools server on an
 * abstract socket, `sumo_devtools_remote`, that admits only Sumo's own uid
 * (ProcessInitializationHandler patch, devtools_auth.cc); the agent is a child of the app, so it
 * is let in. The desktop's CDP backend opens a WebSocket by URL: here every WebSocket goes to that
 * socket instead (the agent opens no other).
 */
import { createHash, randomBytes } from 'node:crypto'
import http from 'node:http'
import net from 'node:net'

/** The names the link helper tries too (packages/link/internal/phone/browser.go). */
export function devtoolsSockets(): string[] {
  const ppid = process.ppid
  return [
    'sumo_devtools_remote',
    `sumo_devtools_remote_${ppid}`,
    'chrome_devtools_remote',
    `chrome_devtools_remote_${ppid}`,
  ].map((name) => `\0${name}`)
}

function versionAt(socketPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        socketPath,
        path: '/json/version',
        headers: { Host: 'localhost' },
        timeout: 3000,
      },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          body += chunk
        })
        res.on('end', () => {
          try {
            const url = new URL(JSON.parse(body).webSocketDebuggerUrl)
            resolve(url.pathname)
          } catch (error) {
            reject(error)
          }
        })
      },
    )
    req.on('timeout', () => req.destroy(new Error('no answer')))
    req.on('error', reject)
  })
}

/** The browser's socket and its browser target's path; retried while Sumo starts. */
export async function findDevtools(
  sockets = devtoolsSockets(),
  waitMs = 30_000,
): Promise<{ socketPath: string; browserPath: string }> {
  const until = Date.now() + waitMs
  let last: unknown
  for (;;) {
    for (const socketPath of sockets) {
      try {
        return { socketPath, browserPath: await versionAt(socketPath) }
      } catch (error) {
        last = error
      }
    }
    if (Date.now() > until) {
      throw new Error(
        `The browser's DevTools socket did not answer: ${last instanceof Error ? last.message : String(last)}`,
      )
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/**
 * A WebSocket client on a local socket, as much of one as the CDP backend uses (onopen, onmessage
 * with text data, onerror, onclose, send, close; backends/cdp.ts). DevTools sends text frames;
 * pings are answered; a frame may be split across reads or arrive fragmented.
 */
export class LocalWebSocket {
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onclose: (() => void) | null = null
  private readonly socket: net.Socket
  private buffer = Buffer.alloc(0)
  /** Reads held back until a large frame is whole (one copy, not one per read). */
  private pending: Buffer[] = []
  private pendingBytes = 0
  private needed = 0
  private fragments: Buffer[] = []
  private open = false
  private closed = false

  constructor(socketPath: string, path: string) {
    const key = randomBytes(16).toString('base64')
    const accept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    this.socket = net.connect({ path: socketPath })
    this.socket.on('connect', () => {
      this.socket.write(
        `GET ${path} HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      )
    })
    this.socket.on('data', (chunk) => {
      this.pending.push(chunk)
      this.pendingBytes += chunk.length
      if (this.buffer.length + this.pendingBytes < this.needed) return
      this.buffer = Buffer.concat([this.buffer, ...this.pending])
      this.pending = []
      this.pendingBytes = 0
      this.needed = 0
      if (!this.open) {
        const end = this.buffer.indexOf('\r\n\r\n')
        if (end < 0) return
        const head = this.buffer.subarray(0, end).toString('latin1')
        this.buffer = this.buffer.subarray(end + 4)
        if (!/^HTTP\/1\.1 101/.test(head) || !head.includes(accept)) {
          this.fail(
            new Error(`DevTools refused the socket: ${head.split('\r\n')[0]}`),
          )
          return
        }
        this.open = true
        this.onopen?.()
      }
      this.readFrames()
    })
    this.socket.on('error', (error) => this.fail(error))
    this.socket.on('close', () => this.finish())
  }

  send(text: string): void {
    if (!this.open || this.closed)
      throw new Error('The DevTools socket is closed')
    this.writeFrame(0x1, Buffer.from(text, 'utf8'))
  }

  close(): void {
    if (this.closed) return
    if (this.open) {
      try {
        this.writeFrame(0x8, Buffer.alloc(0))
      } catch {
        // Already gone.
      }
    }
    this.socket.end()
    this.finish()
  }

  private writeFrame(opcode: number, payload: Buffer): void {
    const length = payload.length
    const head =
      length < 126
        ? Buffer.alloc(2)
        : length < 65536
          ? Buffer.alloc(4)
          : Buffer.alloc(10)
    head[0] = 0x80 | opcode
    if (length < 126) {
      head[1] = 0x80 | length
    } else if (length < 65536) {
      head[1] = 0x80 | 126
      head.writeUInt16BE(length, 2)
    } else {
      head[1] = 0x80 | 127
      head.writeBigUInt64BE(BigInt(length), 2)
    }
    // A client masks every frame (RFC 6455 5.3).
    const mask = randomBytes(4)
    const masked = Buffer.allocUnsafe(length)
    for (let i = 0; i < length; i++) masked[i] = payload[i] ^ mask[i & 3]
    this.socket.write(Buffer.concat([head, mask, masked]))
  }

  private readFrames(): void {
    for (;;) {
      const b = this.buffer
      if (b.length < 2) return
      const fin = (b[0] & 0x80) !== 0
      const opcode = b[0] & 0x0f
      const masked = (b[1] & 0x80) !== 0
      let length = b[1] & 0x7f
      let offset = 2
      if (length === 126) {
        if (b.length < 4) return
        length = b.readUInt16BE(2)
        offset = 4
      } else if (length === 127) {
        if (b.length < 10) return
        length = Number(b.readBigUInt64BE(2))
        offset = 10
      }
      const maskAt = offset
      if (masked) offset += 4
      if (b.length < offset + length) {
        this.needed = offset + length
        return
      }
      let payload = b.subarray(offset, offset + length)
      if (masked) {
        const mask = b.subarray(maskAt, maskAt + 4)
        payload = Buffer.from(payload.map((byte, i) => byte ^ mask[i & 3]))
      }
      this.buffer = b.subarray(offset + length)
      if (opcode === 0x8) {
        this.close()
        return
      }
      if (opcode === 0x9) {
        this.writeFrame(0xa, Buffer.from(payload))
        continue
      }
      if (opcode === 0xa) continue
      this.fragments.push(Buffer.from(payload))
      if (!fin) continue
      const message = Buffer.concat(this.fragments).toString('utf8')
      this.fragments = []
      this.onmessage?.({ data: message })
    }
  }

  private fail(error: unknown): void {
    this.onerror?.(error)
    this.socket.destroy()
    this.finish()
  }

  private finish(): void {
    if (this.closed) return
    this.closed = true
    this.open = false
    this.onclose?.()
  }
}

/** Every WebSocket the agent opens goes to the browser's socket, at the path its URL names. */
export function useDevtoolsSocket(socketPath: string): void {
  class DevtoolsWebSocket extends LocalWebSocket {
    constructor(url: string | URL) {
      const parsed = new URL(String(url))
      super(socketPath, `${parsed.pathname}${parsed.search}`)
    }
  }
  ;(globalThis as { WebSocket: unknown }).WebSocket = DevtoolsWebSocket
}
