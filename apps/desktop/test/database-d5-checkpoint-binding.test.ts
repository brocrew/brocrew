import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { DatabaseSnapshotPlan, RecoveryDatabaseEvidence } from '../src/main/database/contracts'
import {
  captureCheckpoint,
  makeCheckpoint,
  CheckpointFailed,
} from '../src/main/recovery/checkpoint'
import { backupsDir, databaseFile } from '../src/main/recovery/layout'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it.each([false, true])(
  'awaits metadata before copy admission with verification=%s',
  async (verified) => {
    const userData = mkdtempSync(join(tmpdir(), 'brocrew-d5-checkpoint-binding-'))
    roots.push(userData)
    let release!: (plan: DatabaseSnapshotPlan) => void
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const metadata = new Promise<DatabaseSnapshotPlan>((resolve) => {
      release = resolve
    })
    const prepareDatabaseSnapshot = vi.fn(() => {
      entered()
      return metadata
    })
    const database: RecoveryDatabaseEvidence = {
      prepareDatabaseSnapshot,
      migrationsOf: vi.fn(),
      buildLineage: vi.fn(),
      inRollbackMode: vi.fn(),
    }
    const failure = new CheckpointFailed('copy admission stopped', false)
    const beforeCopy = vi.fn(async () => {
      throw failure
    })
    const verifyCopy = vi.fn(async () => ({ kind: 'ok' as const }))
    const copyTo = vi.fn()
    const signal = new AbortController().signal
    const expectedMigrations = [{ createdAt: 123, hash: 'recorded-hash' }]
    const options = {
      database,
      userData,
      ownership: 'sole' as const,
      appVersion: 'test',
      build: null,
      reason: 'before-migration' as const,
      verifyCopy,
      beforeCopy,
      signal,
      expectedMigrations,
    }
    const capturing = verified ? makeCheckpoint(options) : captureCheckpoint(options)
    const rejected = expect(capturing).rejects.toBe(failure)
    await started
    try {
      expect(beforeCopy).not.toHaveBeenCalled()
      expect(copyTo).not.toHaveBeenCalled()
      expect(existsSync(backupsDir(userData))).toBe(false)
      expect(prepareDatabaseSnapshot).toHaveBeenCalledWith(databaseFile(userData), {
        userData,
        signal,
        expectedMigrations,
        verifySource: verified,
      })
    } finally {
      release({ bytes: 2718, copyTo })
    }
    await rejected
    expect(beforeCopy).toHaveBeenCalledTimes(1)
    expect(beforeCopy).toHaveBeenCalledWith(2718)
    expect(copyTo).not.toHaveBeenCalled()
    expect(verifyCopy).not.toHaveBeenCalled()
    expect(existsSync(backupsDir(userData))).toBe(false)
  },
)
