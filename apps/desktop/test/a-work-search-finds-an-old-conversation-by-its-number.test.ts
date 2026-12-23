import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import { WORK_SEARCH_BOUNDS, type WorkSearchQuery } from '../src/shared/work-search'

// Card 1669: a search reads conversations newest first and stops when its time is up, so a number
// typed for an old conversation was never reached.
const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const AT = 1_700_000_000_000
const CONVERSATIONS = 60
let dir: string
let file: string
let db: AppDatabase
let store: SessionStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fictional-number-search-'))
  file = join(dir, 'db.sqlite')
  db = openDatabase(file)
  applyMigrations(db, migrations)
  store = createSessionStore(db, () => AT)
  for (let n = 1; n <= CONVERSATIONS; n++) {
    const id = `sess_${n}`
    store.create({
      id,
      provider: 'claude',
      cwd: '/work',
      approvalMode: 'ask',
      profileId: 'default',
    })
    store.ensurePersonalRoot(id, AT + n)
    store.append(id, 0, { type: 'status', state: 'idle' }, AT + n)
  }
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

/** The first page of a search whose clock runs out after a part of the conversations. */
function firstPage(query: WorkSearchQuery) {
  let clock = AT
  const engine = new WorkSearchEngine(file, () => (clock += WORK_SEARCH_BOUNDS.pageMs / 50))
  try {
    const read = engine.read(`sess_${CONVERSATIONS}`, query)
    if (!read.ok) throw new Error(read.reason)
    return read.page
  } finally {
    engine.close()
  }
}

it.each(['W2', 'w2', ' W2 '])('finds the conversation %j names on the first page', (words) => {
  const page = firstPage({ words, limit: 20, includeConversationMetadata: true })
  expect(page.hits.map((hit) => hit.address)).toContain('W2')
  // The scan itself still stopped early, and still says so.
  expect(page.searched).toBeLessThan(CONVERSATIONS)
  expect(page.complete).toBe(false)
})

it('finds the conversation that holds the task a longer number names, and shows that task', () => {
  const root = store.workByLabel('W2')!
  const task = {
    piece: 'work_fictional',
    parent: root.piece,
    givenBy: 'sess_2',
    title: 'Count the fictional boats',
    brief: 'Count them.',
  }
  const number = store.numberUnder(root.piece)
  store.recordGive(
    { ...task, number, owner: 'sess_1', folder: null, inputs: [] },
    store.nextOrdinal('sess_1'),
    { type: 'work_given', label: 'W2.1', ...task },
    AT + 1,
  )
  const page = firstPage({ words: 'W2.1', limit: 20, includeConversationMetadata: true })
  expect(page.hits.map((hit) => hit.conversation)).toEqual(['sess_1'])
  expect(page.hits[0]!.matched_tasks.map((one) => one.label)).toEqual(['W2.1'])
})

it('names nothing for a number no task has', () => {
  const page = firstPage({ words: 'W999', limit: 20, includeConversationMetadata: true })
  expect(page.hits).toEqual([])
})
