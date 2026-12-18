import { onTestFinished } from 'vitest'
import { filesLibraryFixture } from './files-library-fixture'

/** The fictional files workspace with its example rows, closed when the test ends. */
export function aFilesWorkspace() {
  const f = filesLibraryFixture()
  onTestFinished(() => f.close())
  f.example()
  const status = (id: string, state: string) =>
    f.store.append(id, f.store.nextOrdinal(id), { type: 'status', state } as never, 3)
  return { ...f, status }
}

/**
 * The fixture's first given task, told in its holder's ledger, so that ledger has pieces to fold.
 */
export function aGivenTaskTold(f: ReturnType<typeof filesLibraryFixture>) {
  const given = f.db
    .prepare(
      `SELECT id, parent_id AS parent, owner_session_id AS holder, given_by_session_id AS giver, title
         FROM work WHERE given_by_session_id IS NOT NULL ORDER BY id LIMIT 1`,
    )
    .get() as { id: string; parent: string; holder: string; giver: string; title: string }
  f.store.append(
    given.holder,
    f.store.nextOrdinal(given.holder),
    {
      type: 'work_given',
      piece: given.id,
      label: 'W1.1',
      parent: given.parent,
      givenBy: given.giver,
      title: given.title,
      brief: given.title,
    } as never,
    3,
  )
  return given
}

/** The giver gives `piece` to `holder` under `parent`, told in the holder's ledger. */
export function giveAnother(
  f: ReturnType<typeof filesLibraryFixture>,
  giver: string,
  holder: string,
  parent: string,
  piece: string,
) {
  f.db
    .prepare(
      `INSERT INTO work (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, created_at)
       VALUES (?, ?, 99, ?, ?, 'Fictional child', 'Fictional brief', 4)`,
    )
    .run(piece, parent, holder, giver)
  f.store.append(
    holder,
    f.store.nextOrdinal(holder),
    {
      type: 'work_given',
      piece,
      label: 'W1.99',
      parent,
      givenBy: giver,
      title: 'Fictional child',
      brief: 'Fictional brief',
    } as never,
    4,
  )
}

/** A new conversation with its own root, to be given to. */
export function aNewHolder(f: ReturnType<typeof filesLibraryFixture>, id: string) {
  f.store.create({
    id,
    provider: 'codex',
    profileId: 'fictional-holder',
    cwd: '/fictional',
    approvalMode: 'ask',
  })
  return { holder: id, parent: f.store.rootOf(id)!.piece }
}
