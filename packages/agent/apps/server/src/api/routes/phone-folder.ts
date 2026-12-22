/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: Settings' folder for phone chats. Read and set from the
 * PC only: a paired phone's request (SumoLink's headers) is refused, so a
 * phone can never give itself a folder on the PC.
 */

import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import {
  phoneFolderFile,
  readPhoneFolder,
  writePhoneFolder,
} from '../../lib/phone-folder'
import { PHONE_CDP_HEADER } from '../services/phone-link'
import type { Env } from '../types'

const PhoneFolderSchema = z.object({
  enabled: z.boolean(),
  path: z.string().max(4096).nullable(),
})

export function createPhoneFolderRoutes(file: () => string = phoneFolderFile) {
  return new Hono<Env>()
    .use(async (c, next) => {
      // Any request that carries SumoLink's header is a phone's, local or not.
      if (c.req.header(PHONE_CDP_HEADER) !== undefined) {
        return c.json(
          { error: 'The folder for phone chats can only be set on the PC' },
          403,
        )
      }
      return next()
    })
    .get('/', async (c) => c.json(await readPhoneFolder(file())))
    .put('/', zValidator('json', PhoneFolderSchema), async (c) => {
      try {
        return c.json(await writePhoneFolder(c.req.valid('json'), file()))
      } catch (error) {
        return c.json(
          { error: error instanceof Error ? error.message : String(error) },
          400,
        )
      }
    })
}
