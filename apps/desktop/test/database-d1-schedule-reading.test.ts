import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import type {
  LedgerScheduleReading,
  ScheduleEvidenceRead,
} from '../src/main/database/ledger-schedule'
import { asyncLedgerScheduleReading } from '../src/main/database/sqlite/ledger/schedule-facet'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('the promised schedule reading binds the admitted native read owner', () => {
  let db: AppDatabase
  let reading: LedgerScheduleReading

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    const store = createSessionStore(db)
    store.create({
      id: 'schedule-reading',
      provider: 'claude',
      cwd: '/fictional-schedule-reading',
      approvalMode: 'ask',
      profileId: 'fictional',
    })
    reading = asyncLedgerScheduleReading(store)
  })

  afterEach(() => {
    if (db.open) db.close()
  })

  it('returns the existing materialized evidence and last status through the promised facet', async () => {
    db.prepare(
      `INSERT INTO events
      (id, session_id, generation, ordinal, type, payload, created_at)
      VALUES ('schedule-life', 'schedule-reading', 0, 0, 'status',
              '{"type":"status","state":"ended"}', 100)`,
    ).run()
    expect(await reading.scheduleEvidenceRows('schedule-reading')).toEqual({
      rows: [
        {
          ordinal: 0,
          at: 100,
          rowType: 'status',
          payload: { type: 'status', state: 'ended' },
        },
      ],
      cut: false,
    })
    expect(await reading.lastStatusAt('schedule-reading')).toBe(100)
    expect(await reading.scheduleEvidenceRows('missing')).toEqual({ rows: [], cut: false })
    expect(await reading.lastStatusAt('missing')).toBeNull()
  })

  it('accepts the canonical readonly evidence without replacing its rows or result', async () => {
    const evidence: ScheduleEvidenceRead = {
      rows: Object.freeze([
        { ordinal: 3, at: 7, rowType: 'status', payload: { type: 'status', state: 'ended' } },
      ]),
      cut: true,
    }
    const bound = asyncLedgerScheduleReading({
      scheduleEvidenceRows: () => evidence,
      lastStatusAt: () => 7,
    })
    expect(await bound.scheduleEvidenceRows('schedule-reading')).toBe(evidence)
    expect(await bound.lastStatusAt('schedule-reading')).toBe(7)
  })

  it('rejects native errors for both reads instead of reporting missing or empty evidence', async () => {
    db.close()
    await expect(reading.scheduleEvidenceRows('schedule-reading')).rejects.toThrow()
    await expect(reading.lastStatusAt('schedule-reading')).rejects.toThrow()
  })
})
