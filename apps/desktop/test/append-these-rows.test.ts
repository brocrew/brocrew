import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { RowToAppend } from '../src/main/database/ledger-appends'
import { appendTheseRowsInTransaction } from '../src/main/database/sqlite/ledger/appends'

/**
 * "Append these rows", the routine every write command appends ledger rows through: several rows
 * for one or more conversations' ledgers, in one transaction. Each row takes the ordinal it names,
 * or the first free one at or after its floor; the answer says which ordinal each row took, so the
 * caller can move a live counter past them.
 */

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

const note = (text: string): TranscriptEvent =>
  ({ type: 'error', message: text, fatal: false }) as TranscriptEvent

describe('append these rows', () => {
  let folder: string
  let db: AppDatabase
  let store: SessionStore

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'brobot2-append-rows-'))
    db = openDatabase(join(folder, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    store = createSessionStore(db)
    for (const id of ['sess_a', 'sess_b']) {
      store.create({ id, provider: 'claude', cwd: folder, approvalMode: 'ask', profileId: 'p' })
    }
  })

  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  const ledger = (id: string) =>
    store.events(id).map(({ ordinal, event }) => ({
      ordinal,
      text: (event as { message?: string }).message,
    }))
  const free = (id: string) => store.nextOrdinal(id)
  const appends = {
    appendTheseRows: (rows: readonly RowToAppend[]) =>
      store.atomically(() => appendTheseRowsInTransaction(store, rows)),
  }

  it('gives rows for one ledger consecutive ordinals, in order, and says which', async () => {
    const first = free('sess_a')
    const took = appends.appendTheseRows([
      { sessionId: 'sess_a', event: note('one'), at: 1, ordinal: { atLeast: 0 } },
      { sessionId: 'sess_a', event: note('two'), at: 1, ordinal: { atLeast: 0 } },
    ])
    expect(took).toEqual([first, first + 1])
    expect(ledger('sess_a').slice(-2)).toEqual([
      { ordinal: first, text: 'one' },
      { ordinal: first + 1, text: 'two' },
    ])
  })

  it('numbers each ledger on its own when rows for two are interleaved', async () => {
    const a = free('sess_a')
    const b = free('sess_b')
    const took = appends.appendTheseRows([
      { sessionId: 'sess_a', event: note('a1'), at: 1, ordinal: { atLeast: 0 } },
      { sessionId: 'sess_b', event: note('b1'), at: 1, ordinal: { atLeast: 0 } },
      { sessionId: 'sess_a', event: note('a2'), at: 1, ordinal: { atLeast: 0 } },
    ])
    expect(took).toEqual([a, b, a + 1])
  })

  it('never takes an ordinal below the floor a live counter gives', async () => {
    const floor = free('sess_a') + 5
    const took = appends.appendTheseRows([
      { sessionId: 'sess_a', event: note('past the counter'), at: 1, ordinal: { atLeast: floor } },
      { sessionId: 'sess_a', event: note('after it'), at: 1, ordinal: { atLeast: floor } },
    ])
    expect(took).toEqual([floor, floor + 1])
  })

  it('writes a row at the ordinal it names', async () => {
    const reserved = free('sess_a') + 2
    expect(
      appends.appendTheseRows([
        { sessionId: 'sess_a', event: note('reserved'), at: 1, ordinal: reserved },
      ]),
    ).toEqual([reserved])
    expect(ledger('sess_a').at(-1)).toEqual({ ordinal: reserved, text: 'reserved' })
  })

  it('writes nothing when one row cannot go in, and says so', async () => {
    const taken = free('sess_a')
    appends.appendTheseRows([
      { sessionId: 'sess_a', event: note('there first'), at: 1, ordinal: taken },
    ])
    const before = { a: ledger('sess_a'), b: ledger('sess_b') }
    expect(() =>
      appends.appendTheseRows([
        { sessionId: 'sess_b', event: note('would go'), at: 1, ordinal: { atLeast: 0 } },
        { sessionId: 'sess_a', event: note('reuses an ordinal'), at: 1, ordinal: taken },
      ]),
    ).toThrow()
    expect({ a: ledger('sess_a'), b: ledger('sess_b') }).toEqual(before)
  })
})
