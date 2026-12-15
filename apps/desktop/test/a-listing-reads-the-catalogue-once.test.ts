import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { aLibraryHost } from './helpers/files-library-fixture'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

let folder: string
let db: AppDatabase
let store: SessionStore
let reads = 0

/** The statement that reads the whole conversation catalogue, counted when it is run. */
function countTheCatalogueReads(): void {
  const prepare = db.prepare.bind(db)
  vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql)
    const wholeCatalogue =
      sql.includes('LEFT JOIN derived_generation') &&
      sql.includes('ORDER BY provider_session.updated_at DESC') &&
      !sql.includes('@identity')
    if (!wholeCatalogue) return statement
    const all = statement.all.bind(statement)
    vi.spyOn(statement, 'all').mockImplementation((...args: unknown[]) => {
      reads++
      return all(...args)
    })
    return statement
  })
}

beforeEach(() => {
  reads = 0
  folder = fixtureFolder('catalogue-once-')
  db = fixtureDatabase(folder)
  countTheCatalogueReads()
  store = createSessionStore(db, () => 10)
  const refer = (id: string, thread: string): void => {
    db.prepare('UPDATE provider_session SET external_ref = ? WHERE id = ?').run(
      JSON.stringify({ provider: 'codex', sessionId: thread, cwd: folder, rotation: 0 }),
      id,
    )
  }
  for (const [id, thread] of [
    ['fictional-readable-1', 'thread-1'],
    ['fictional-readable-2', 'thread-2'],
    ['fictional-readable-3', 'thread-3'],
  ] as const) {
    store.create({ id, provider: 'codex', cwd: folder, approvalMode: 'ask', profileId: 'worker' })
    store.append(id, 0, { type: 'user_turn', text: 'a fictional request' }, 11)
    store.append(id, 1, { type: 'turn', state: 'completed' }, 12)
    refer(id, thread)
  }
  // Never given a provider id: it can only be listed as one that cannot be resumed.
  store.create({
    id: 'fictional-never-named',
    provider: 'codex',
    cwd: folder,
    approvalMode: 'ask',
    profileId: 'worker',
  })
  // A conversation found in the person's own provider folder cannot be reopened here either.
  store.adopt({
    id: 'fictional-own-folder',
    provider: 'codex',
    sessionId: 'thread-home',
    cwd: folder,
    profileId: null,
    createdAt: 5,
    updatedAt: 6,
  })
  // A sub-agent of an adopted parent.
  store.adopt({
    id: 'fictional-child',
    provider: 'codex',
    sessionId: 'thread-child',
    cwd: folder,
    profileId: 'worker',
    createdAt: 7,
    updatedAt: 8,
    child: { parentSessionId: 'thread-1' },
  })
  reads = 0
})

afterEach(() => {
  vi.restoreAllMocks()
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

it('hands back the same rows in the same order as the two separate reads', () => {
  const separately = { resumable: store.resumable(), unresumable: store.unresumable() }
  expect(separately.resumable.length).toBeGreaterThan(2)
  expect(separately.unresumable.length).toBeGreaterThan(1)
  reads = 0
  const together = store.catalogue()
  expect(reads).toBe(1)
  expect(JSON.stringify(together)).toBe(JSON.stringify(separately))
})

it('reads the catalogue once for a whole listing, and again only after the listing moved', async () => {
  const host = aLibraryHost(folder, { store })
  try {
    reads = 0
    const resumable = host.resumableSessions()
    const unresumable = host.unresumableSessions()
    expect(reads).toBe(1)
    expect(resumable.map((row) => row.sessionId).sort()).toEqual(
      store
        .resumable()
        .map((row) => row.sessionId)
        .sort(),
    )
    expect(unresumable.map((row) => [row.sessionId, row.reason])).toEqual(
      store.unresumable().map((row) => [row.sessionId, row.reason]),
    )

    reads = 0
    host.resumableSessions()
    host.unresumableSessions()
    expect(reads).toBe(0)

    store.append('fictional-readable-1', 2, { type: 'status', state: 'idle' }, 20)
    reads = 0
    host.resumableSessions()
    host.unresumableSessions()
    expect(reads).toBe(1)
  } finally {
    await host.closeAll()
  }
})
