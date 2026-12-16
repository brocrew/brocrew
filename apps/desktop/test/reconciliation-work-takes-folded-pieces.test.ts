import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { adoptOwnerWithChild } from './helpers/adopt-owner-with-child'

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) close()
})

function aStoreWithOneOwner() {
  const directory = mkdtempSync(join(tmpdir(), 'reconciliation-folded-'))
  const db = openDatabase(join(directory, 'fictional.sqlite'))
  cleanup.push(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
  const store = createSessionStore(db)
  adoptOwnerWithChild(store, 'alpha', directory, 'Fictional open work')
  return store
}

it('reconciliation work reads the pieces it is handed instead of folding the holder again', () => {
  const store = aStoreWithOneOwner()
  const holders = new Set(['alpha'])
  const expected = store.reconciliationWork(holders, rowsUnreadOnce())
  const folded = store.openPiecesOf('alpha', rowsUnreadOnce())
  const fold = vi.spyOn(store, 'openPiecesOf')
  const handOver = vi.fn(() => folded)
  expect(store.reconciliationWork(holders, rowsUnreadOnce(), handOver)).toEqual(expected)
  expect(handOver).toHaveBeenCalledTimes(1)
  expect(handOver).toHaveBeenCalledWith('alpha')
  expect(fold).not.toHaveBeenCalled()
})

it('reconciliation work still folds each holder itself when it is handed nothing', () => {
  const store = aStoreWithOneOwner()
  const fold = vi.spyOn(store, 'openPiecesOf')
  const unread = rowsUnreadOnce()
  store.reconciliationWork(new Set(['alpha']), unread)
  expect(fold).toHaveBeenCalledTimes(1)
  expect(fold).toHaveBeenCalledWith('alpha', unread)
})
