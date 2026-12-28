import { platform } from 'node:os'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'

// Meta (Cmd) on macOS, Control on everything else.
const PLATFORM_MODIFIER = platform() === 'darwin' ? 4 : 2
export const SELECT_ALL = platform() === 'darwin' ? 'Meta+a' : 'Control+a'

export interface KeyInfo {
  code: string
  keyCode: number | undefined
}

const KEY_MAP: Record<string, KeyInfo> = {
  Backspace: { code: 'Backspace', keyCode: 8 },
  Tab: { code: 'Tab', keyCode: 9 },
  Enter: { code: 'Enter', keyCode: 13 },
  Escape: { code: 'Escape', keyCode: 27 },
  Space: { code: 'Space', keyCode: 32 },
  ' ': { code: 'Space', keyCode: 32 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  End: { code: 'End', keyCode: 35 },
  Home: { code: 'Home', keyCode: 36 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  Insert: { code: 'Insert', keyCode: 45 },
  Delete: { code: 'Delete', keyCode: 46 },
  Shift: { code: 'ShiftLeft', keyCode: 16 },
  Control: { code: 'ControlLeft', keyCode: 17 },
  Alt: { code: 'AltLeft', keyCode: 18 },
  Meta: { code: 'MetaLeft', keyCode: 91 },
  F1: { code: 'F1', keyCode: 112 },
  F2: { code: 'F2', keyCode: 113 },
  F3: { code: 'F3', keyCode: 114 },
  F4: { code: 'F4', keyCode: 115 },
  F5: { code: 'F5', keyCode: 116 },
  F6: { code: 'F6', keyCode: 117 },
  F7: { code: 'F7', keyCode: 118 },
  F8: { code: 'F8', keyCode: 119 },
  F9: { code: 'F9', keyCode: 120 },
  F10: { code: 'F10', keyCode: 121 },
  F11: { code: 'F11', keyCode: 122 },
  F12: { code: 'F12', keyCode: 123 },
}

const KEY_ALIASES: Record<string, string> = {
  Return: 'Enter',
  Esc: 'Escape',
  Del: 'Delete',
  Ctrl: 'Control',
  Cmd: 'Meta',
  Command: 'Meta',
  Option: 'Alt',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
}

const KEY_NORMALIZE = new Map<string, string>()
for (const key of Object.keys(KEY_MAP))
  KEY_NORMALIZE.set(key.toLowerCase(), key)
for (const [alias, canonical] of Object.entries(KEY_ALIASES)) {
  KEY_NORMALIZE.set(alias.toLowerCase(), canonical)
}

export function normalizeKey(key: string): string {
  if (KEY_MAP[key]) return key
  return KEY_NORMALIZE.get(key.toLowerCase()) ?? key
}

const VALID_NAMED_KEYS = Object.keys(KEY_MAP).filter((k) => k.length > 1)

function validateKey(key: string): void {
  if (KEY_MAP[key] || key.length === 1) return
  const aliases = Object.entries(KEY_ALIASES)
    .map(([alias, canonical]) => `${alias} → ${canonical}`)
    .join(', ')
  throw new Error(
    `Unknown key: "${key}". Valid keys: ${VALID_NAMED_KEYS.join(', ')}, ` +
      `single characters (a-z, A-Z, 0-9, symbols). Aliases: ${aliases}`,
  )
}

const KEY_TEXT: Record<string, string> = {
  Enter: '\r',
  Tab: '\t',
  Space: ' ',
  ' ': ' ',
}

function getCharText(key: string): string {
  if (KEY_TEXT[key]) return KEY_TEXT[key]
  return key.length === 1 ? key : ''
}

const MODIFIER_BIT: Record<string, number> = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: 8,
}

export function getKeyInfo(key: string): KeyInfo {
  if (KEY_MAP[key]) return KEY_MAP[key]
  if (key.length === 1) {
    if (key >= 'a' && key <= 'z') {
      return {
        code: `Key${key.toUpperCase()}`,
        keyCode: key.toUpperCase().charCodeAt(0),
      }
    }
    if (key >= 'A' && key <= 'Z')
      return { code: `Key${key}`, keyCode: key.charCodeAt(0) }
    if (key >= '0' && key <= '9')
      return { code: `Digit${key}`, keyCode: key.charCodeAt(0) }
  }
  return { code: key, keyCode: undefined }
}

export function modifierBitmask(modifiers: string[]): number {
  let mask = 0
  for (const mod of modifiers) mask |= MODIFIER_BIT[mod] ?? 0
  return mask
}

/**
 * How many characters go out before typing waits for the browser's answers.
 * Every awaited event costs a
 * full round trip, about a second on the phone link, so a 50-letter search
 * took over two minutes. The events are sent back to back in order (one
 * session keeps them in order) and awaited a chunk at a time.
 */
const TYPE_CHUNK = 32

/**
 * Types literal text character-by-character, emitting keydown/char/keyup so
 * frameworks observe it. A line break is inserted as text, never pressed as Enter
 * (Enter in a chat box would send the message before the rest of it is
 * typed). Each break waits for the keys before it, so the text keeps its
 * order. A one-line field drops the break.
 */
export async function typeText(
  session: ProtocolApi,
  text: string,
): Promise<void> {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  for (const [i, line] of lines.entries()) {
    if (i > 0) {
      // A browser that refuses insertText gets Shift+Enter, a line break in
      // chat boxes and text areas alike; never a bare Enter.
      await session.Input.insertText({ text: '\n' }).catch(() =>
        pressCombo(session, 'Shift+Enter'),
      )
    }
    await typeLine(session, line)
  }
}

async function typeLine(session: ProtocolApi, line: string): Promise<void> {
  const chars = [...line]
  for (let start = 0; start < chars.length; start += TYPE_CHUNK) {
    const sent: Promise<unknown>[] = []
    for (const char of chars.slice(start, start + TYPE_CHUNK)) {
      const info = getKeyInfo(char)
      sent.push(
        session.Input.dispatchKeyEvent({
          type: 'keyDown',
          key: char,
          code: info.code,
          windowsVirtualKeyCode: info.keyCode,
        }),
        session.Input.dispatchKeyEvent({ type: 'char', text: char, key: char }),
        session.Input.dispatchKeyEvent({
          type: 'keyUp',
          key: char,
          code: info.code,
          windowsVirtualKeyCode: info.keyCode,
        }),
      )
    }
    await Promise.all(sent)
  }
}

/** Select-all + backspace, using the platform's primary modifier. */
export async function clearField(session: ProtocolApi): Promise<void> {
  await Promise.all([
    session.Input.dispatchKeyEvent({
      type: 'keyDown',
      key: 'a',
      code: 'KeyA',
      modifiers: PLATFORM_MODIFIER,
      windowsVirtualKeyCode: 65,
    }),
    session.Input.dispatchKeyEvent({
      type: 'keyUp',
      key: 'a',
      code: 'KeyA',
      modifiers: PLATFORM_MODIFIER,
      windowsVirtualKeyCode: 65,
    }),
    session.Input.dispatchKeyEvent({
      type: 'keyDown',
      key: 'Backspace',
      code: 'Backspace',
      windowsVirtualKeyCode: 8,
    }),
    session.Input.dispatchKeyEvent({
      type: 'keyUp',
      key: 'Backspace',
      code: 'Backspace',
      windowsVirtualKeyCode: 8,
    }),
  ])
}

function parseKeyCombo(input: string): { key: string; modifiers: string[] } {
  const parts: string[] = []
  let current = ''
  for (const ch of input) {
    if (ch === '+' && current) {
      parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  if (current) parts.push(current)
  if (parts.length === 0) throw new Error('Empty key input')
  return { key: parts[parts.length - 1], modifiers: parts.slice(0, -1) }
}

/** Presses a key or combo like "Enter" / "Control+a" / "Meta+Shift+z". `hold`: how long the key stays down. */
export async function pressCombo(
  session: ProtocolApi,
  key: string,
  hold?: () => Promise<void>,
): Promise<void> {
  const parsed = parseKeyCombo(key)
  const mainKey = normalizeKey(parsed.key)
  const modifiers = parsed.modifiers.map(normalizeKey)

  validateKey(mainKey)
  for (const mod of modifiers) validateKey(mod)

  const modBitmask = modifierBitmask(modifiers)
  // All events go out back to back, in order, and are awaited together.
  const sent: Promise<unknown>[] = []
  for (const mod of modifiers) {
    const info = getKeyInfo(mod)
    sent.push(
      session.Input.dispatchKeyEvent({
        type: 'keyDown',
        key: mod,
        code: info.code,
        windowsVirtualKeyCode: info.keyCode,
      }),
    )
  }

  const mainInfo = getKeyInfo(mainKey)
  // Control/Alt/Meta suppress character generation; Shift does not.
  const suppressChar = modifiers.some(
    (m) => m === 'Control' || m === 'Alt' || m === 'Meta',
  )
  const text = suppressChar ? '' : getCharText(mainKey)

  sent.push(
    session.Input.dispatchKeyEvent({
      type: 'keyDown',
      key: mainKey,
      code: mainInfo.code,
      modifiers: modBitmask,
      windowsVirtualKeyCode: mainInfo.keyCode,
      ...(text && { text }),
    }),
  )
  let stopped: { error: unknown } | undefined
  if (hold) {
    for (const event of sent) event.catch(() => {})
    // Stopped while a key is down: it still comes up below.
    await hold().catch((error) => {
      stopped = { error }
    })
  }
  sent.push(
    session.Input.dispatchKeyEvent({
      type: 'keyUp',
      key: mainKey,
      code: mainInfo.code,
      modifiers: modBitmask,
      windowsVirtualKeyCode: mainInfo.keyCode,
    }),
  )

  for (const mod of modifiers.reverse()) {
    const info = getKeyInfo(mod)
    sent.push(
      session.Input.dispatchKeyEvent({
        type: 'keyUp',
        key: mod,
        code: info.code,
        windowsVirtualKeyCode: info.keyCode,
      }),
    )
  }
  await Promise.all(sent)
  if (stopped) throw stopped.error
}
