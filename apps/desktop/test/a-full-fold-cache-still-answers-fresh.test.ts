import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { windowFoldCache } from '../src/main/db/window-fold-cache'
import { rowsUnreadOnce } from '../src/shared/rows-unread'

/**
 * The window worker makes a store per read over one shared fold cache. Once that cache is full, a
 * conversation that keeps moving cannot be kept, so each read folds it again: the answer is still
 * the fresh one a cold store gives, and the conversations already kept stay kept.
 */
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const brief = 'A fictional brief that says what is wanted and why. '.repeat(40)

let dir: string | undefined
let db: AppDatabase | undefined
afterEach(() => {
  db?.close()
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  db = dir = undefined
})

function give(writer: SessionStore, owner: string, n: number): void {
  writer.append(
    owner,
    writer.nextOrdinal(owner),
    {
      type: 'work_given',
      piece: `${owner}-piece-${n}`,
      label: `W${owner}.${n}`,
      parent: null,
      givenBy: owner,
      title: 'Fictional child',
      brief,
    } as never,
    1_800_000_000_000 + n,
  )
}

it('answers a moving conversation fresh from a full cache and keeps the idle ones kept', () => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-full-fold-cache-'))
  db = openDatabase(join(dir, 'db.sqlite'))
  applyMigrations(db, migrationsDir)
  const writer = createSessionStore(db)
  const idle = ['sess_a', 'sess_b', 'sess_c']
  for (const id of [...idle, 'sess_busy']) {
    writer.create({ id, provider: 'claude', cwd: dir, approvalMode: 'ask', profileId: 'd' })
    give(writer, id, 1)
  }
  const readOver = (cache: ReturnType<typeof windowFoldCache>) =>
    createSessionStore(db!, Date.now, undefined, Math.random, undefined, true, cache)
  const piecesOf = (store: SessionStore, id: string) => store.piecesOwnedBy(id, rowsUnreadOnce())
  // The smallest budget that keeps one idle conversation's pieces fold.
  const keeps = (budget: number) => {
    const probe = windowFoldCache(budget)
    piecesOf(readOver(probe), 'sess_a')
    return probe.get('pieces')!.has('sess_a')
  }
  let low = 0
  let high = 1024
  while (!keeps(high)) high *= 2
  while (high - low > 64) {
    const middle = Math.floor((low + high) / 2)
    if (keeps(middle)) high = middle
    else low = middle
  }
  // Room for the three idle conversations' folds, not for a fourth that holds two pieces or more.
  const cache = windowFoldCache(Math.floor(3.5 * high))
  const aRead = () => readOver(cache)

  const first = aRead()
  for (const id of idle) piecesOf(first, id)
  const kept = cache.get('pieces')!
  expect(idle.every((id) => kept.has(id))).toBe(true)

  for (let n = 2; n <= 4; n++) {
    give(writer, 'sess_busy', n)
    const busy = piecesOf(aRead(), 'sess_busy')
    expect(busy).toEqual(piecesOf(createSessionStore(db), 'sess_busy'))
    expect(busy.map((one) => one.piece)).toContain(`sess_busy-piece-${n}`)
    expect(kept.has('sess_busy')).toBe(false)
    expect(idle.every((id) => kept.has(id))).toBe(true)
  }
})
