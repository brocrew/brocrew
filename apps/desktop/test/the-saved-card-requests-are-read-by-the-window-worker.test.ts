import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { windowReadQuery } from '../src/main/database/window-read-protocol'
import { restoreSavedDrafts, wholeOpenRequests } from '../src/main/saved-drafts'
import { draftHandoffBeforeDrawing } from '../src/renderer/src/lib/kept-drafts'
import { deferred } from './helpers/test-timing'

/**
 * At launch the requests behind saved card words are asked about off the main thread: one read of
 * the window's worker, which answers what the store would. Draft restore does not wait for it.
 */

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
let dir: string
let db: AppDatabase
let store: SessionStore
let engine: WindowReadEngine
const next = new Map<string, number>()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-open-requests-'))
  const file = join(dir, 'db.sqlite')
  db = openDatabase(file)
  applyMigrations(db, migrations)
  store = createSessionStore(db)
  next.clear()
  engine = new WindowReadEngine(file)
})
afterEach(() => {
  engine.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function asks(id: string, request: string): void {
  store.create({ id, provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
  const at = next.get(id) ?? 0
  next.set(id, at + 2)
  store.append(
    id,
    at,
    { type: 'request_routed', requestId: request, to: 'the-parent', parent: 'p' },
    1,
  )
  store.append(id, at + 1, { type: 'request_escalated', requestId: request }, 2)
}

it('names the requests a worker read finds open, with what the store says about the read', () => {
  asks('a', 'req_a')
  asks('b', 'req_b')
  const read = engine.read({ kind: 'open-requests', requests: ['req_a'] })
  const unread = store.questionsAPersonMustAnswer(undefined, ['req_a'])

  expect(read).toEqual({
    kind: 'open-requests',
    open: unread.rows.map((row) => row.requestId),
    rowsUnread: unread.rowsUnread,
    ledgersSkipped: unread.ledgersSkipped ?? 0,
  })
  expect(read).toMatchObject({ open: ['req_a'] })
})

it('is a query the worker accepts, and refuses one with no request list', () => {
  expect(windowReadQuery.safeParse({ kind: 'open-requests', requests: ['req_a'] }).success).toBe(
    true,
  )
  expect(windowReadQuery.safeParse({ kind: 'open-requests' }).success).toBe(false)
})

it('restores the saved card words before the worker can say which requests are over', async () => {
  asks('a', 'req_a')
  const answer = wholeOpenRequests(
    store.questionsAPersonMustAnswer(undefined, ['req_a', 'req_gone']),
  )
  const dropped: string[][] = []
  const book = {
    drafts: [
      { slot: 'card:answer:req_a', text: 'still asked', attached: [] },
      { slot: 'card:answer:req_gone', text: 'long over', attached: [] },
    ],
  }
  const worker = deferred<ReadonlySet<string> | null>()
  const handoff = await draftHandoffBeforeDrawing(
    () =>
      restoreSavedDrafts(book, {
        exists: () => true,
        openRequests: () => worker.promise,
        drop: (slots) => dropped.push(slots),
      }),
    1,
  )
  expect(handoff.take()).toEqual(book)
  expect(dropped).toEqual([])

  worker.resolve(answer)
  await worker.promise
  expect(dropped).toEqual([['card:answer:req_gone']])
})
