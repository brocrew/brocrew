import { expect, it } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { countFoldRows } from './helpers/fold-counting-engine'

/**
 * A conversation's pieces are folded once on main, whoever reads them first. The turn block reads
 * those same rows, each with when it last changed.
 */
it("the turn block's first read takes the pieces already kept, with when each last changed", () => {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const append = (event: Record<string, unknown>, at: number) =>
    f.store.append(given.holder, f.store.nextOrdinal(given.holder), event as never, at)
  const progress = (line: string, at: number) =>
    append({ type: 'work_status_set', piece: given.id, line, by: given.holder }, at)
  progress('Fictional progress', 7)

  const counted = countFoldRows(f.db)
  // A launch: nothing is kept until a read keeps it.
  const store = createSessionStore(f.db)
  const pieces = store.piecesOwnedBy(given.holder, rowsUnreadOnce())
  counted.rows = 0
  const turnBlock = store.turnBlockPiecesOwnedBy(given.holder, rowsUnreadOnce())
  expect(counted.rows).toBe(0)
  const cold = () => createSessionStore(f.db).turnBlockPiecesOwnedBy(given.holder, rowsUnreadOnce())
  expect(turnBlock).toEqual(cold())
  // The same rows the other reads get, each with when it last changed.
  expect(turnBlock).toEqual(
    pieces.map((row, at) => ({
      ...row,
      lastRecordedChangeAt: turnBlock[at]!.lastRecordedChangeAt,
    })),
  )
  expect(turnBlock.find((row) => row.piece === given.id)?.lastRecordedChangeAt).toBe(7)

  // Carried forward over a row written since, it says the newer change, as a whole fold does.
  progress('More fictional progress', 9)
  const carried = store.turnBlockPiecesOwnedBy(given.holder, rowsUnreadOnce())
  expect(carried).toEqual(cold())
  expect(carried.find((row) => row.piece === given.id)?.lastRecordedChangeAt).toBe(9)

  // A row nobody can read changes none of the times the other rows said.
  f.db
    .prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES ('fictional-torn-row', ?, 0, ?, 'work_status_set', '{torn', 10)`,
    )
    .run(given.holder, f.store.nextOrdinal(given.holder))
  expect(cold().find((row) => row.piece === given.id)?.lastRecordedChangeAt).toBe(9)
})
