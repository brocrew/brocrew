import { expect, it, vi } from 'vitest'
import { readWindowWork, type WholeTableReadings } from '../src/main/database/window-work-reading'
import { createSessionStore } from '../src/main/db/session-store'
import { aFilesWorkspace } from './helpers/a-given-task-told'

/**
 * The window's work read lists every conversation: the conversation rows, the owners and givers of
 * work, and any ledger that has no conversation row. Ledgers without a row are looked for one index
 * step at a time, once, and kept; a conversation added later is found each time through its row.
 */
const LEDGER_WALK = 'WITH RECURSIVE ledger(id)'

it('finds an orphan ledger once, keeps it, and still finds a conversation added after', () => {
  const f = aFilesWorkspace()
  const store = createSessionStore(f.db)
  // A ledger row whose conversation row is absent: only possible with foreign keys off.
  f.db.pragma('foreign_keys = OFF')
  f.db
    .prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES ('orphan-event', 'fictional-orphan', 0, 0, 'status', '{"type":"status","state":"idle"}', 1)`,
    )
    .run()
  f.db.pragma('foreign_keys = ON')
  const ids = (reading: ReturnType<typeof readWindowWork>) =>
    reading.owners.map((one) => one.id).sort()
  const everyone = () =>
    [
      ...new Set(
        [
          ...(f.db.prepare('SELECT id FROM provider_session').all() as { id: string }[]),
          ...(f.db.prepare('SELECT owner_session_id AS id FROM work').all() as { id: string }[]),
          ...(f.db
            .prepare(
              'SELECT given_by_session_id AS id FROM work WHERE given_by_session_id IS NOT NULL',
            )
            .all() as { id: string }[]),
          { id: 'fictional-orphan' },
        ].map(({ id }) => id),
      ),
    ].sort()

  const prepared = vi.spyOn(f.db, 'prepare')
  const kept: WholeTableReadings = {}
  const first = readWindowWork(f.db, store, true, undefined, kept)
  expect(ids(first)).toEqual(everyone())
  expect(kept.orphans).toEqual(['fictional-orphan'])
  expect(prepared.mock.calls.filter(([sql]) => String(sql).includes(LEDGER_WALK))).toHaveLength(1)

  prepared.mockClear()
  f.store.create({
    id: 'fictional-new',
    provider: 'codex',
    profileId: 'fictional-new',
    cwd: '/fictional',
    approvalMode: 'ask',
  })
  const second = readWindowWork(f.db, store, true, undefined, kept)
  expect(ids(second)).toEqual(everyone())
  expect(ids(second)).toContain('fictional-new')
  expect(prepared.mock.calls.filter(([sql]) => String(sql).includes(LEDGER_WALK))).toHaveLength(0)

  // Without kept readings each read looks again, and finds the same ids.
  expect(ids(readWindowWork(f.db, store, true))).toEqual(everyone())
})
