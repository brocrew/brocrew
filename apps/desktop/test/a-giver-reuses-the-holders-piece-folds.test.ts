import { rmSync } from 'node:fs'
import { expect, it, onTestFinished, vi } from 'vitest'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { createSessionStore } from '../src/main/db/session-store'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * Card 359 D6: the registration notice reads, without an unread counter, the work each id the
 * conversation stands for gave. Two givers sharing one holder fold that holder once, and a later
 * append, same-ordinal correction or torn row is still seen.
 */
it('two givers sharing one holder fold it once, and still see a changed or torn ledger', () => {
  const folder = fixtureFolder('given-piece-folds-')
  const db = fixtureDatabase(folder)
  onTestFinished(() => {
    vi.restoreAllMocks()
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  let folds = 0
  const prepare = db.prepare.bind(db)
  vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql)
    if (!sql.includes("THEN json_remove(payload, '$.sent', '$.given', '$.text', '$.attachments'")) {
      return statement
    }
    const iterate = statement.iterate.bind(statement)
    vi.spyOn(statement, 'iterate').mockImplementation((...params) => {
      folds++
      return iterate(...params)
    })
    return statement
  })
  const store = createSessionStore(db)
  for (const id of ['giver', 'earlier-giver', 'holder']) {
    store.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
  }
  const give = (giver: string, title: string) => {
    const root = store.rootOf(giver)!
    const piece = {
      piece: `piece-${giver}`,
      parent: root.piece,
      givenBy: giver,
      title,
      brief: 'Do the work',
    }
    store.recordGive(
      { ...piece, number: 1, owner: 'holder', folder: null, inputs: [] },
      store.nextOrdinal('holder'),
      { ...piece, type: 'work_given', label: `${root.label}.1` },
      1,
    )
    return piece
  }
  const piece = give('giver', 'First')
  const earlier = give('earlier-giver', 'Earlier')
  // As the registration notice reads them: each id it stands for, with no unread counter.
  expect(['giver', 'earlier-giver'].map((id) => store.piecesGivenBy(id))).toMatchObject([
    [{ piece: piece.piece, title: 'First', owner: 'holder' }],
    [{ piece: earlier.piece, title: 'Earlier', owner: 'holder' }],
  ])
  expect(folds).toBe(1)

  const retitledAt = store.nextOrdinal('holder')
  const retitle = (title: string) => ({
    type: 'work_retitled' as const,
    piece: piece.piece,
    title,
    by: 'giver',
  })
  store.append('holder', retitledAt, retitle('Appended'), 2)
  expect(store.piecesGivenBy('giver')).toMatchObject([{ title: 'Appended' }])
  const correction = db.prepare(
    "UPDATE events SET payload = ? WHERE session_id = 'holder' AND ordinal = ?",
  )
  correction.run(JSON.stringify(retitle('Corrected')), retitledAt)
  expect(store.piecesGivenBy('giver')).toMatchObject([{ title: 'Corrected' }])

  correction.run('{', retitledAt)
  expect(store.piecesGivenBy('giver')).toMatchObject([{ title: 'First' }])
  const unread = rowsUnreadOnce()
  expect(store.piecesGivenBy('giver', unread)).toMatchObject([{ title: 'First' }])
  expect(unread.count).toBe(1)
})
