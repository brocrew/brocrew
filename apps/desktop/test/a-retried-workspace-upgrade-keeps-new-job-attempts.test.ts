import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  importScheduleAttemptsFile,
  scheduleAttemptsIn,
  type ConversationAttempts,
} from '../src/main/database/sqlite/workspace/schedule-attempts'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { firstMigrationsIn, MIGRATIONS_FOLDER } from './recovery/lib/migration-journal'

function recordOfRun(at: number): ConversationAttempts {
  return {
    attempts: [],
    admittedAt: at,
    told: [],
    runs: { 'fictional-job': { runAt: at - 1, startedAt: at, unanswered: 1 } },
    notStartedSaid: {},
    at,
  }
}

it('keeps a newer recorded job run when the next start retries an older workspace import', () => {
  const folder = mkdtempSync(join(tmpdir(), 'job-attempt-upgrade-'))
  const path = join(folder, 'brobot2.sqlite')
  const legacyFile = join(folder, 'schedule-attempts.json')
  const older = recordOfRun(1000)
  const newer = recordOfRun(2000)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  let db = openDatabase(path)
  try {
    // v0.2.17 shipped through 0021 and kept scheduled-job attempts beside SQLite.
    applyMigrations(db, firstMigrationsIn(folder, 22))
    writeFileSync(legacyFile, JSON.stringify({ conversations: { cedar: older } }))
    db.close()

    db = openDatabase(path)
    applyMigrations(db, MIGRATIONS_FOLDER)
    db.exec(`CREATE TRIGGER fail_the_import BEFORE INSERT ON imported_side_file
      WHEN NEW.name = 'schedule-attempts.json'
      BEGIN SELECT RAISE(ABORT, 'injected import write failure'); END;`)
    importScheduleAttemptsFile(db, folder)
    expect(warn).toHaveBeenCalledWith(
      'BroCrew kept schedule-attempts.json and could not import it:',
      expect.objectContaining({ message: 'injected import write failure' }),
    )
    expect(scheduleAttemptsIn(db).read()).toEqual({ conversations: {} })
    expect(existsSync(legacyFile)).toBe(true)

    db.exec('DROP TRIGGER fail_the_import')
    scheduleAttemptsIn(db).write({ conversations: { cedar: newer } })
    db.close()

    db = openDatabase(path)
    applyMigrations(db, MIGRATIONS_FOLDER)
    expect(scheduleAttemptsIn(db).read()).toEqual({ conversations: { cedar: newer } })
    importScheduleAttemptsFile(db, folder)
    expect(scheduleAttemptsIn(db).read()).toEqual({ conversations: { cedar: newer } })
  } finally {
    warn.mockRestore()
    if (db.open) db.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
