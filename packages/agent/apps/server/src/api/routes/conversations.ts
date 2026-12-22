/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { zValidator } from '@hono/zod-validator'
import type { UIMessage } from 'ai'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import {
  type ConversationStore,
  DbConversationStore,
} from '../../lib/conversations/conversation-store'
import { phoneCallerOf } from '../services/phone-link'
import type { Env } from '../types'
import { isLocalhostRequest } from '../utils/security'
import { ConversationIdParamSchema } from '../utils/validation'

type ConversationRouteStore = Pick<
  ConversationStore,
  'list' | 'get' | 'delete' | 'insertIfAbsent'
>

const ImportConversationSchema = z.object({
  messages: z.array(
    z.custom<UIMessage>((value) => typeof value === 'object' && value !== null),
  ),
  lastMessagedAt: z.number().optional(),
  targetType: z.enum(['sumo', 'claude', 'codex']).optional(),
  origin: z.string().optional(),
  agentId: z.string().optional(),
})

/**
 * SumoLink: a paired phone's History is its own chats only. The
 * desktop's is every chat. Undefined for the desktop; a phone's id, or '' for a
 * phone that was not named (which then sees nothing).
 */
function phoneDeviceOf(c: Context<Env>): string | undefined {
  const phone = phoneCallerOf(isLocalhostRequest(c), (name) =>
    c.req.header(name),
  )
  return phone ? (phone.device ?? '') : undefined
}

export function createConversationRoutes(
  options: { store?: ConversationRouteStore } = {},
) {
  const store = options.store ?? new DbConversationStore()

  return new Hono<Env>()
    .get('/', async (c) => {
      const device = phoneDeviceOf(c)
      if (device === '') return c.json({ conversations: [] })
      return c.json({
        conversations: await store.list(device ? { deviceId: device } : {}),
      })
    })
    .get(
      '/:conversationId',
      zValidator('param', ConversationIdParamSchema),
      async (c) => {
        const conversation = await store.get(
          c.req.valid('param').conversationId,
        )
        const device = phoneDeviceOf(c)
        if (
          !conversation ||
          (device !== undefined && conversation.deviceId !== device)
        )
          return c.json({ error: 'Unknown conversation' }, 404)
        return c.json({ conversation })
      },
    )
    .put(
      '/:conversationId',
      zValidator('param', ConversationIdParamSchema),
      zValidator('json', ImportConversationSchema),
      async (c) => {
        const { conversationId } = c.req.valid('param')
        const body = c.req.valid('json')
        // Import must never clobber a newer server row for the same id, so this
        // is insert-if-absent, not an upsert.
        const conversation = await store.insertIfAbsent({
          id: conversationId,
          messages: body.messages,
          targetType: body.targetType ?? 'sumo',
          origin: body.origin,
          agentId: body.agentId,
          lastMessagedAt: body.lastMessagedAt,
        })
        return c.json({ conversation, imported: conversation !== null })
      },
    )
    .delete(
      '/:conversationId',
      zValidator('param', ConversationIdParamSchema),
      async (c) => {
        const { conversationId } = c.req.valid('param')
        const device = phoneDeviceOf(c)
        if (device !== undefined) {
          const conversation = await store.get(conversationId)
          if (!conversation || conversation.deviceId !== device)
            return c.json({ error: 'Unknown conversation' }, 404)
        }
        const deleted = await store.delete(conversationId)
        if (!deleted) return c.json({ error: 'Unknown conversation' }, 404)
        return c.json({ success: true })
      },
    )
}
