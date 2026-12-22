/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * `bun:sqlite` for the phone's agent, on Node's own `node:sqlite` (Node 24 on the phone). The
 * server's database layer (drizzle's bun-sqlite driver, lib/db/client.ts) runs unchanged on it:
 * it uses exec, prepare (run, all, get, values), query and transaction. The phone build puts this
 * module in place of `bun:sqlite` (scripts/build-phone-agent.ts).
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite'

type Param = null | number | bigint | string | Uint8Array
type Params = unknown[]

/** Bun binds true/false and undefined; node:sqlite takes neither. */
function bindable(params: Params): Param[] {
  return params.map((value) => {
    if (value === undefined) return null
    if (typeof value === 'boolean') return value ? 1 : 0
    return value as Param
  })
}

export class Statement {
  constructor(private readonly statement: StatementSync) {}

  run(...params: Params): {
    changes: number
    lastInsertRowid: number | bigint
  } {
    const result = this.statement.run(...bindable(params))
    return {
      changes: Number(result.changes),
      lastInsertRowid: result.lastInsertRowid,
    }
  }

  all(...params: Params): unknown[] {
    return this.statement.all(...bindable(params))
  }

  get(...params: Params): unknown {
    return this.statement.get(...bindable(params)) ?? null
  }

  values(...params: Params): unknown[][] {
    this.statement.setReturnArrays(true)
    try {
      return this.statement.all(...bindable(params)) as unknown as unknown[][]
    } finally {
      this.statement.setReturnArrays(false)
    }
  }

  finalize(): void {}
}

type Transaction<A extends unknown[], R> = ((...args: A) => R) & {
  deferred: (...args: A) => R
  immediate: (...args: A) => R
  exclusive: (...args: A) => R
}

export class Database {
  private readonly db: DatabaseSync

  constructor(path = ':memory:', _options?: unknown) {
    this.db = new DatabaseSync(path)
  }

  exec(sql: string): void {
    this.db.exec(sql)
  }

  run(sql: string, ...params: Params): { changes: number } {
    return this.prepare(sql).run(...params)
  }

  prepare(sql: string): Statement {
    return new Statement(this.db.prepare(sql))
  }

  query(sql: string): Statement {
    return this.prepare(sql)
  }

  transaction<A extends unknown[], R>(
    fn: (...args: A) => R,
  ): Transaction<A, R> {
    const wrap =
      (begin: string) =>
      (...args: A): R => {
        this.db.exec(begin)
        try {
          const result = fn(...args)
          this.db.exec('COMMIT')
          return result
        } catch (error) {
          this.db.exec('ROLLBACK')
          throw error
        }
      }
    return Object.assign(wrap('BEGIN'), {
      deferred: wrap('BEGIN DEFERRED'),
      immediate: wrap('BEGIN IMMEDIATE'),
      exclusive: wrap('BEGIN EXCLUSIVE'),
    })
  }

  close(): void {
    this.db.close()
  }
}

export default Database
