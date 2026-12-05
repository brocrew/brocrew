import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import * as sessionStore from '../src/main/db/session-store'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import { WORK_SEARCH_BOUNDS } from '../src/shared/work-search'

/**
 * Building a session store costs tens of milliseconds, and an ordinary search page has 250 ms: a
 * store for each conversation checked would leave a page room for only a handful. Each
 * conversation still has its own read limits.
 */

vi.mock('../src/main/db/session-store', async (importOriginal) => {
  const original = await importOriginal<typeof sessionStore>()
  return { ...original, createSessionStore: vi.fn(original.createSessionStore) }
})

const directory = mkdtempSync(join(tmpdir(), 'fictional-search-stores-'))
const file = join(directory, 'fictional.sqlite')
const db = openDatabase(file)
applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
const store = sessionStore.createSessionStore(db)
const ids = Array.from({ length: 12 }, (_, index) => `fictional_${String(index)}`)
// The one written last, so every search checks it first.
const oversized = ids[11]!

beforeAll(() => {
  for (const [index, id] of ids.entries()) {
    store.create({
      id,
      provider: 'codex',
      profileId: 'profile_0',
      cwd: directory,
      approvalMode: 'ask',
    })
    store.titleConversation(
      id,
      store.nextOrdinal(id),
      { type: 'titled', title: 'Shelf inventory', author: { kind: 'person' } },
      1_000 + index,
    )
  }
  // One task whose brief is past what a search may read from a single conversation.
  const parent = store.rootOf(ids[0]!)!
  const number = store.numberUnder(parent.piece)
  const given = {
    type: 'work_given' as const,
    piece: 'work_oversized',
    label: `${parent.label}.${String(number)}`,
    parent: parent.piece,
    givenBy: ids[0]!,
    title: 'Oversized',
    brief: 'x'.repeat(WORK_SEARCH_BOUNDS.cellBytes + 1),
    definitionOfDone: 'Fictional',
  }
  store.recordGive(
    { ...given, number, owner: oversized, folder: null, inputs: [] },
    store.nextOrdinal(oversized),
    given,
    2_000,
  )
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

/** One page of an ordinary search, narrowed to a profile so that only conversations are read. */
const search = (words: string) => {
  const engine = new WorkSearchEngine(file, () => 1)
  try {
    const result = engine.read(ids[0]!, { profile: 'profile_0', words, limit: 20 })
    if (!result.ok) throw new Error('no page')
    return result.page
  } finally {
    engine.close()
  }
}

it('builds its session store once for a page, however many conversations it checks', () => {
  vi.mocked(sessionStore.createSessionStore).mockClear()
  const page = search('no-match-canary')

  expect(page.searched).toBe(ids.length)
  expect(sessionStore.createSessionStore).toHaveBeenCalledTimes(1)
})

it('keeps one conversation past its read limit from costing the ones after it', () => {
  const page = search('Shelf inventory')

  expect(page.complete).toBe(false)
  expect(page.hits.map((hit) => hit.conversation).sort()).toEqual(
    ids.filter((id) => id !== oversized).sort(),
  )
})
