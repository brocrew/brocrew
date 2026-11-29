import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { toPersistedEvents } from '../src/main/db/stored-event-codec'

/**
 * Card 801: a routed-request read drops `sent` and `given` from each row in its JavaScript parse,
 * where SQLite's `json_remove` per row used to. Every row must come out exactly as before, the
 * rows SQLite could not read included.
 */
describe('routed rows trimmed in the parse read exactly as SQLite trimmed them', () => {
  let directory: string
  let db: AppDatabase
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'fictional-routed-trim-'))
    db = openDatabase(join(directory, 'fictional.sqlite'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const payloads: readonly string[] = [
    JSON.stringify({ type: 'request_routed', requestId: 'fictional-1', to: 'a-person' }),
    JSON.stringify({
      type: 'request_routed',
      requestId: 'fictional-2',
      to: 'the-parent',
      parent: 'fictional-parent',
      sent: { at: 7, words: 'fictional' },
      given: ['fictional-piece'],
    }),
    JSON.stringify({
      type: 'user_decision',
      requestId: 'fictional-2',
      outcome: 'answered',
      sent: null,
      nested: { sent: 'kept', given: 'kept' },
    }),
    JSON.stringify({ type: 'status', state: 'ended', given: 1 }),
    JSON.stringify(['not', 'an', 'object']),
    JSON.stringify('a string'),
    'null',
    '{"type": "request_routed", torn',
    '',
  ]

  const asSQLiteTrimmed = (payload: string) =>
    (
      db
        .prepare(
          `SELECT CASE WHEN json_valid(@p) THEN json_remove(@p, '$.sent', '$.given') ELSE @p END AS payload`,
        )
        .get({ p: payload }) as { payload: string }
    ).payload

  it('gives the same events and the same skips for every row', () => {
    for (const [index, payload] of payloads.entries()) {
      const row = { ordinal: index, created_at: 1_000 + index }
      const before: number[] = []
      const after: number[] = []
      const old = toPersistedEvents([{ ...row, payload: asSQLiteTrimmed(payload) }], (ordinal) =>
        before.push(ordinal),
      )
      const now = toPersistedEvents([{ ...row, payload }], (ordinal) => after.push(ordinal), [
        'sent',
        'given',
      ])
      expect({ payload, events: now, skipped: after }).toEqual({
        payload,
        events: old,
        skipped: before,
      })
    }
  })

  it('leaves a read that names no keys exactly as it was', () => {
    const payload = payloads[1]!
    const row = { ordinal: 1, created_at: 1_001, payload }
    expect(toPersistedEvents([row], undefined, [])).toEqual(toPersistedEvents([row]))
    expect(JSON.stringify(toPersistedEvents([row])[0]?.event)).toContain('"sent"')
  })
})
