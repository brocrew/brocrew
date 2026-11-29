import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  createSqliteDraftStorage,
  importDraftsFile,
} from '../src/main/database/sqlite/workspace/drafts'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { savedDraftsFrom } from '../src/main/saved-drafts'
import { LAUNCHER_SLOT } from '../src/shared/saved-drafts'
import { firstMigrationsIn, MIGRATIONS_FOLDER } from './recovery/lib/migration-journal'

it('does not restore a legacy draft after the new app saved and cleared the same slot', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'draft-upgrade-'))
  const path = join(folder, 'brobot2.sqlite')
  const legacyFile = join(folder, 'drafts.json')
  const oldDraft = { slot: LAUNCHER_SLOT, text: 'First version', attached: [] }
  const newerDraft = { ...oldDraft, text: 'Words I sent' }
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  let db = openDatabase(path)
  try {
    // v0.2.17 shipped through 0021 and wrote its draft book beside the database.
    applyMigrations(db, firstMigrationsIn(folder, 22))
    const untouched = { ...oldDraft, slot: 'session:cedar', text: 'Untouched legacy draft' }
    writeFileSync(legacyFile, JSON.stringify({ version: 1, drafts: [oldDraft, untouched] }))
    db.close()

    db = openDatabase(path)
    applyMigrations(db, MIGRATIONS_FOLDER)
    db.exec(`CREATE TRIGGER fail_the_import BEFORE INSERT ON imported_side_file
      WHEN NEW.name = 'drafts.json'
      BEGIN SELECT RAISE(ABORT, 'injected draft import write failure'); END;`)
    importDraftsFile(db, folder)
    expect(warn).toHaveBeenCalledWith(
      'BroCrew kept drafts.json and could not import it:',
      expect.objectContaining({ message: 'injected draft import write failure' }),
    )
    expect(existsSync(legacyFile)).toBe(true)

    db.exec('DROP TRIGGER fail_the_import')
    const drafts = createSqliteDraftStorage(db)
    expect(savedDraftsFrom(drafts.read())).toEqual({ drafts: [] })
    expect(await drafts.persist({ drafts: [newerDraft] })).toBe('saved')
    expect(await drafts.persist({ drafts: [], cleared: [LAUNCHER_SLOT] })).toBe('saved')
    db.close()

    db = openDatabase(path)
    applyMigrations(db, MIGRATIONS_FOLDER)
    const reopened = createSqliteDraftStorage(db)
    expect(savedDraftsFrom(reopened.read())).toEqual({ drafts: [] })
    importDraftsFile(db, folder)
    expect(savedDraftsFrom(reopened.read())).toEqual({ drafts: [] })
    expect(existsSync(legacyFile)).toBe(false)
  } finally {
    warn.mockRestore()
    if (db.open) db.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
