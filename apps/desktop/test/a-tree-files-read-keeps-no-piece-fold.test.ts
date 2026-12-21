import { rmSync } from 'node:fs'
import { afterAll, expect, it } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

// Card 345: a tree's Files read folds every owner in the tree once. Kept, those folds held every
// owner's pieces until the read ended, which ran the window reader out of memory.

// Only the piece fold's own query strips a queued message's text this way.
const PIECE_FOLD = "THEN json_remove(payload, '$.sent', '$.given', '$.text', '$.attachments'"
const folder = fixtureFolder('tree-files-folds-')
const db = fixtureDatabase(folder)
let pieceFolds = 0
const prepare = db.prepare.bind(db)
;(db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
  const statement = prepare(sql)
  if (!sql.includes(PIECE_FOLD)) return statement
  return new Proxy(statement, {
    get(native, key) {
      const value: unknown = Reflect.get(native, key, native)
      if (typeof value !== 'function') return value
      if (key !== 'iterate' && key !== 'all') return value.bind(native)
      return (...args: unknown[]) => {
        pieceFolds += 1
        return value.apply(native, args)
      }
    },
  })
}) as typeof db.prepare
const store = createSessionStore(db)
afterAll(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

it('reads a tree with a piece fold already kept, and keeps none of its own', () => {
  store.create({
    id: 'giver',
    provider: 'claude',
    profileId: 'giver',
    cwd: folder,
    approvalMode: 'ask',
  })
  const root = store.rootOf('giver')!
  const given = { piece: 'one', parent: root.piece, givenBy: 'giver', title: 'One', brief: 'Brief' }
  store.recordGive(
    { ...given, number: 1, owner: 'giver', folder: null, inputs: [] },
    0,
    {
      type: 'work_given',
      ...given,
      label: `${root.label}.1`,
    },
    1,
  )
  const made = store.addResource(
    {
      piece: 'one',
      role: 'made',
      title: 'Result',
      summary: null,
      name: 'result.md',
      sha256: 'a'.repeat(64),
      bytes: 1,
      addedBy: 'giver',
    },
    2,
  )
  store.append(
    'giver',
    1,
    {
      type: 'work_replied',
      piece: 'one',
      outcome: 'done',
      summary: 'Done',
      resources: [made.resource],
      resultDocument: made.resource,
    },
    3,
  )
  const asked = { scope: 'tree', holder: 'giver', givers: ['giver'] } as const
  const read = () => {
    const before = pieceFolds
    const files = store.filesKeptTogether(asked)
    return { folds: pieceFolds - before, files }
  }

  const first = read()
  const second = read()
  expect(first.files.tree).toEqual([
    expect.objectContaining({
      mainResult: true,
      resource: expect.objectContaining({ resource: made.resource }),
    }),
  ])
  expect([first.folds, second.folds]).toEqual([1, 1])
  expect(second.files).toEqual(first.files)

  // Another read keeps the fold; the tree's read then uses it instead of folding again.
  store.filesKept(asked)
  const kept = read()
  expect(kept.folds).toBe(0)
  expect(kept.files).toEqual(first.files)
})
