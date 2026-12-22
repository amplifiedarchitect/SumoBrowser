/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { InferInsertModel, InferSelectModel } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'
import type { OAuthRegistration } from '../../clients/oauth/token-manager'
import { secretJson, secretText } from '../secret'

export const oauthTokens = sqliteTable(
  'oauth_tokens',
  {
    sumoId: text('sumo_id').notNull(),
    provider: text('provider').notNull(),
    accessToken: secretText('access_token').notNull(),
    refreshToken: secretText('refresh_token').notNull(),
    expiresAt: integer('expires_at').notNull(),
    email: text('email'),
    accountId: text('account_id'),
    /**
     * Sumo's own registration with the provider (ChatGPT); outlives a sign-out.
     * Sealed: it carries the sign-in's ID token.
     */
    registration: secretJson<OAuthRegistration>('registration'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sumoId, table.provider] }),
    index('oauth_tokens_sumo_id_idx').on(table.sumoId),
  ],
)

export type OAuthTokenRow = InferSelectModel<typeof oauthTokens>
export type NewOAuthTokenRow = InferInsertModel<typeof oauthTokens>
