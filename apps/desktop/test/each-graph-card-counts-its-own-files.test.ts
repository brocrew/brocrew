import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

let folder: string
let db: AppDatabase
let store: SessionStore
let clock: number

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'brobot2-graph-files-'))
  db = openDatabase(join(folder, 'brobot2.sqlite'))
  applyMigrations(db, migrations)
  clock = 1_800_000_000_000
  store = createSessionStore(db, () => clock++)
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

function conversation(id: string, parent?: string): string {
  store.create({
    id,
    provider: 'codex',
    cwd: folder,
    approvalMode: 'ask',
    profileId: 'baker',
    ...(parent === undefined ? {} : { parentSessionId: parent }),
  })
  return id
}

/** The task's own row, and its entry in the ledger of the conversation that holds it. */
function give(from: string, to: string, piece: string, number: number): void {
  const root = store.rootOf(from)!.piece
  db.prepare(
    `INSERT INTO work (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, created_at)
     VALUES (?, ?, ?, ?, ?, 'Bake bread', 'Bake bread', ?)`,
  ).run(piece, root, number, to, from, clock++)
  store.append(
    to,
    number - 1,
    {
      type: 'work_given',
      piece,
      label: piece,
      parent: root,
      givenBy: from,
      title: 'Bake bread',
      brief: 'Bake bread',
    },
    clock++,
  )
}

const keep = (piece: string, content: string) =>
  store.addResource(
    {
      piece,
      role: 'made',
      title: content,
      summary: null,
      name: `${content}.md`,
      sha256: content.repeat(64),
      bytes: 1,
      addedBy: null,
    },
    clock++,
  )

it('counts the different files on each conversation’s own root and on each task', () => {
  const stall = conversation('sess_stall')
  const baker = conversation('sess_baker', stall)
  const permit = conversation('sess_permit')
  const empty = conversation('sess_empty')
  const outside = conversation('sess_outside')
  give(stall, baker, 'work_bread', 1)
  give(stall, baker, 'work_rolls', 2)
  for (const content of ['a', 'b', 'b']) keep('work_bread', content)
  keep(store.rootOf(stall)!.piece, 'a')
  keep(store.rootOf(permit)!.piece, 'c')
  keep(store.rootOf(permit)!.piece, 'd')
  keep(store.rootOf(outside)!.piece, 'e')

  const asked = [stall, baker, permit, empty]
  const { rows } = store.forestNodesOf(asked, new Set(asked), []).nodes
  const roots = rows.flatMap((row) =>
    row.node === 'a-conversation' ? [[row.conversation, row.rootFiles?.count]] : [],
  )
  expect(roots).toEqual([
    [stall, 1],
    [baker, undefined],
    [permit, 2],
    [empty, undefined],
  ])
  const tasks = rows.flatMap((row) => (row.node === 'a-task' ? [[row.work.piece, row.files]] : []))
  expect(tasks).toEqual([
    ['work_bread', 2],
    ['work_rolls', undefined],
  ])
  const root = store.rootOf(permit)!
  expect(rows.find((row) => row.node === 'a-conversation' && row.conversation === permit)).toEqual(
    expect.objectContaining({ rootFiles: { piece: root.piece, label: root.label, count: 2 } }),
  )
})
