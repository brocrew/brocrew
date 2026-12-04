import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import type { WorkSearchQuery } from '../src/shared/work-search'

/**
 * A conversation that matched when the search began is listed on some page, even if it is
 * active while the caller pages through the results. Activity moves `updated_at`, the sort key.
 */

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const AT = 1_700_000_000_000
let dir: string
let file: string
let db: AppDatabase
let store: SessionStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fictional-moving-search-'))
  file = join(dir, 'db.sqlite')
  db = openDatabase(file)
  applyMigrations(db, migrations)
  store = createSessionStore(db, () => AT)
  const conversations = [
    ['sess_old', 'Fictional harbour survey, first leg'],
    ['sess_mid', 'Unrelated garden plan'],
    ['sess_new', 'Fictional harbour survey, second leg'],
  ] as const
  conversations.forEach(([id, title], index) => {
    store.create({
      id,
      provider: 'claude',
      cwd: '/work',
      approvalMode: 'ask',
      profileId: 'default',
    })
    store.append(id, 0, { type: 'status', state: 'idle' }, AT + index * 10)
    store.titleConversation(
      id,
      1,
      { type: 'titled', title, author: { kind: 'person' } },
      AT + index * 10 + 1,
    )
  })
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function pageThrough(query: WorkSearchQuery) {
  const engine = new WorkSearchEngine(file, () => AT)
  try {
    const seen = new Set<string>()
    const first = engine.read('sess_new', query)
    if (!first.ok) throw new Error('first page failed')
    for (const hit of first.page.hits) seen.add(hit.conversation)
    // The oldest conversation gets one ordinary event before the caller asks for the next page.
    const ordinal = store.nextOrdinal('sess_old')
    store.append('sess_old', ordinal, { type: 'status', state: 'working' }, AT + 100)
    let page = first.page
    for (let n = 0; page.next_cursor !== null && n < 20; n++) {
      const next = engine.read('sess_new', { ...query, cursor: page.next_cursor })
      if (!next.ok) throw new Error('continuation failed')
      page = next.page
      for (const hit of page.hits) seen.add(hit.conversation)
    }
    return { seen: [...seen].sort(), complete: page.complete, next_cursor: page.next_cursor }
  } finally {
    engine.close()
  }
}

it('search_work pages keep a matching conversation that becomes active mid-search (words)', () => {
  expect(pageThrough({ words: 'harbour', limit: 1 })).toEqual({
    seen: ['sess_new', 'sess_old'],
    complete: true,
    next_cursor: null,
  })
})

it('search_work pages keep a matching conversation that becomes active mid-search (no words)', () => {
  expect(pageThrough({ limit: 1 })).toEqual({
    seen: ['sess_mid', 'sess_new', 'sess_old'],
    complete: true,
    next_cursor: null,
  })
})

/** Titles a fictional conversation, creating it first when it is not there yet. */
function titled(id: string, title: string, at: number) {
  if (db.prepare('SELECT 1 FROM provider_session WHERE id = ?').get(id) === undefined)
    store.create({
      id,
      provider: 'claude',
      cwd: '/work',
      approvalMode: 'ask',
      profileId: 'default',
    })
  store.titleConversation(
    id,
    store.nextOrdinal(id),
    { type: 'titled', title, author: { kind: 'person' } },
    at,
  )
}

/** Reads a title search one match at a time, with something happening after the first page. */
function titlePages(words: string, between: () => void) {
  const engine = new WorkSearchEngine(file, () => AT)
  try {
    const pages: { hits: string[]; complete: boolean }[] = []
    let cursor: string | undefined
    for (let n = 0; n < 20; n++) {
      const result = engine.read('sess_new', { words, limit: 1, cursor })
      if (!result.ok) throw new Error(`a page was refused: ${result.reason}`)
      pages.push({
        hits: result.page.hits.map((hit) => hit.conversation),
        complete: result.page.complete,
      })
      cursor = result.page.next_cursor ?? undefined
      if (n === 0) between()
      if (cursor === undefined) return pages
    }
    throw new Error('the pages never ended')
  } finally {
    engine.close()
  }
}

it('a conversation renamed between pages of a title search is still found by a later page', () => {
  const ids = ['sess_first', 'sess_second', 'sess_third']
  ids.forEach((id, n) => titled(id, `Driftquartz ledger ${String(n)}`, AT + 200 + n))
  const found = (between: () => void) =>
    [...new Set(titlePages('Driftquartz', between).flatMap((page) => page.hits))].sort()
  // Control: with nothing changing, the pages find all three.
  expect(found(() => {})).toEqual(ids)
  // The oldest is renamed after the first page and still matches.
  expect(found(() => titled(ids[0]!, 'Driftquartz ledger renamed', AT + 300))).toEqual(ids)
})

it('a rename and a conversation that turns active between pages leave each match shown exactly once, and complete only at the end', () => {
  const ids = ['sess_skew_a', 'sess_skew_b', 'sess_skew_c', 'sess_skew_d']
  ids.forEach((id, n) => titled(id, `Skewbrook ledger ${String(n)}`, AT + 200 + n))
  const pages = titlePages('Skewbrook', () => {
    // The oldest is renamed, and the newest-but-one turns active, both after page one.
    titled(ids[0]!, 'Skewbrook ledger renamed', AT + 300)
    titled(ids[2]!, 'Skewbrook ledger 2 again', AT + 310)
  })
  // A title match is named by one page and then given its details by the next, so a
  // conversation may open two pages in a row; it never returns after that.
  const shown = pages.flatMap((page) => page.hits).filter((id, n, all) => id !== all[n - 1])
  expect(shown.sort()).toEqual(ids)
  expect(pages.slice(0, -1).every((page) => !page.complete)).toBe(true)
  expect(pages[pages.length - 1]!.complete).toBe(true)
})
