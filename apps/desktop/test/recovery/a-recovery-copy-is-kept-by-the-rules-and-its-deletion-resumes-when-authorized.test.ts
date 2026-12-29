import { openCheckpointForRead } from './lib/recovery-files'
import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  checkpointNeeded,
  isIntact,
  listCheckpoints,
  listOfferable,
  captureCheckpoint,
  resumeCapturedCheckpoints,
  prune,
  recordSuccessfulStart,
  retainedCopyInfo,
  deleteRetainedCopy,
  type MakeCheckpointOptions,
} from '../../src/main/recovery/checkpoint'
import { parseManifest } from '../../src/main/recovery/contract'
import { migrationsOf } from '../../src/main/recovery/database-facts'
import { nodeFs } from '../../src/main/recovery/files'
import { finishReplacement } from '../../src/main/recovery/replace-checkpoint'
import {
  LINEAGE,
  START,
  minute,
  DAY_MS,
  liveFile,
  aLiveWorkspace,
  aCopiedWorkspace,
  sha256,
  coded,
  SOLE,
  make,
  manifestPath,
  anHourAndMoreAgo,
} from './lib/a-checkpoint-world'

describe('recovery copy retention and Settings', () => {
  it('lets Settings delete each of two retained versions after this version starts successfully', async () => {
    const userData = aLiveWorkspace()
    const older = await make(userData, { appVersion: '0.1.18', now: () => START })
    const newer = await make(userData, { appVersion: '0.1.19', now: () => minute(1) })
    const options = { ...SOLE, currentAppVersion: '0.1.19' }
    await recordSuccessfulStart(userData, LINEAGE, options)
    expect(await deleteRetainedCopy(userData, LINEAGE, newer.manifest.id, options)).toBe(true)
    expect(await retainedCopyInfo(userData, LINEAGE, options)).toMatchObject({
      id: older.manifest.id,
    })
    expect(
      await deleteRetainedCopy(userData, LINEAGE, older.manifest.id, {
        ...options,
        currentAppVersion: '0.1.18',
      }),
    ).toBe(false)
    expect(await deleteRetainedCopy(userData, LINEAGE, older.manifest.id, options)).toBe(true)
    expect(await retainedCopyInfo(userData, LINEAGE, options)).toBeNull()
  })

  it('keeps the last copy across the former expiry boundary', async () => {
    const { userData, copy } = await aCopiedWorkspace({ now: () => START })
    expect(await prune(userData, LINEAGE, { ...SOLE, now: () => START + 3 * DAY_MS - 1 })).toEqual(
      [],
    )
    expect(await prune(userData, LINEAGE, { ...SOLE, now: () => START + 3 * DAY_MS })).toEqual([])
    expect(await isIntact(copy)).toBe(true)
  })

  it('keeps its copy after three successful starts and does not recreate it on the fourth', async () => {
    const { userData, copy } = await aCopiedWorkspace()
    const version = copy.manifest.madeBy.appVersion
    const options = { ...SOLE, currentAppVersion: version }
    for (let starts = 1; starts <= 3; starts++) {
      await recordSuccessfulStart(userData, LINEAGE, options)
      await prune(userData, LINEAGE, options)
      expect(await listOfferable(userData, LINEAGE)).toHaveLength(1)
    }
    expect(
      await checkpointNeeded({
        userData,
        database: await migrationsOf(liveFile(userData)),
        lineage: LINEAGE,
        release: version,
      }),
    ).toBeNull()
    expect(
      await checkpointNeeded({
        userData,
        database: await migrationsOf(liveFile(userData)),
        lineage: LINEAGE,
        release: '9.0.0',
      }),
    ).toBeNull()
  })

  it('shows total copied bytes; Delete now removes the selected copy', async () => {
    const userData = aLiveWorkspace()
    writeFileSync(join(userData, 'drafts.json'), '{"draft":"fictional"}')
    writeFileSync(join(userData, 'workspace.json'), '{"name":"fictional"}')
    const copy = await make(userData)
    // The record names only what a restore puts back; the size is of all the folder holds.
    expect(copy.manifest.files.map((file) => file.name)).not.toContain('workspace.json')
    const folder = dirname(manifestPath(userData, copy.manifest.id))
    const held = readdirSync(folder)
      .map((name) => statSync(join(folder, name)).size)
      .reduce((sum, size) => sum + size, 0)
    const options = { ...SOLE, currentAppVersion: copy.manifest.madeBy.appVersion }
    await recordSuccessfulStart(userData, LINEAGE, options)
    const info = await retainedCopyInfo(userData, LINEAGE, options)
    expect(info).toMatchObject({
      id: copy.manifest.id,
      bytes: held,
    })
    expect(await deleteRetainedCopy(userData, LINEAGE, copy.manifest.id, options)).toBe(true)
    expect(await retainedCopyInfo(userData, LINEAGE, options)).toBeNull()
    expect(
      await checkpointNeeded({
        userData,
        database: await migrationsOf(liveFile(userData)),
        lineage: LINEAGE,
        release: copy.manifest.madeBy.appVersion,
      }),
    ).toBeNull()
  })

  it.each(['taken', 'unknown'] as const)(
    'Settings delete refuses %s ownership',
    async (ownership) => {
      const { userData, copy } = await aCopiedWorkspace()
      expect(await deleteRetainedCopy(userData, LINEAGE, copy.manifest.id, { ownership })).toBe(
        false,
      )
      expect(await listCheckpoints(userData)).toHaveLength(1)
    },
  )

  it('Settings delete refuses stale ids, damage and unreadable manifests', async () => {
    const { userData, copy } = await aCopiedWorkspace()
    const options = { ...SOLE, currentAppVersion: copy.manifest.madeBy.appVersion }
    await recordSuccessfulStart(userData, LINEAGE, options)
    expect(await deleteRetainedCopy(userData, LINEAGE, randomUUID(), options)).toBe(false)
    const held = manifestPath(userData, copy.manifest.id)
    const denied = {
      ...nodeFs,
      readFile: (path: string) =>
        path === held ? Promise.reject(coded('EIO')) : nodeFs.readFile(path),
    }
    expect(
      await deleteRetainedCopy(userData, LINEAGE, copy.manifest.id, { ...options, fs: denied }),
    ).toBe(false)
    writeFileSync(join(copy.folder, 'database.sqlite'), 'damage')
    expect(await deleteRetainedCopy(userData, LINEAGE, copy.manifest.id, options)).toBe(false)
    expect(await listCheckpoints(userData)).toHaveLength(1)
  })

  it('leaves manual timestamp-named sqlite copies untouched, regardless of age', async () => {
    const userData = aLiveWorkspace()
    const personal = join(userData, 'backups', '20260101-020202')
    mkdirSync(personal, { recursive: true, mode: 0o755 })
    writeFileSync(join(personal, 'brobot2.sqlite'), 'a fictional manual operations copy')
    anHourAndMoreAgo(userData, '20260101-020202')
    const before = readFileSync(join(personal, 'brobot2.sqlite'))
    const copy = await make(userData, { now: () => START })
    expect(await prune(userData, LINEAGE, { ...SOLE, now: () => START + 4 * DAY_MS })).toEqual([])
    expect(readdirSync(personal)).toEqual(['brobot2.sqlite'])
    expect(readFileSync(join(personal, 'brobot2.sqlite'))).toEqual(before)
    expect(await isIntact(copy)).toBe(true)
  })
})

describe('retention safety boundaries', () => {
  it('protects the newest copy even after thirty days', async () => {
    const { userData, copy } = await aCopiedWorkspace({ now: () => START })
    expect(await prune(userData, LINEAGE, { ...SOLE, now: () => START + 30 * DAY_MS })).toEqual([])
    expect(await isIntact(copy)).toBe(true)
  })

  it('does not count checks, failed opens, other versions, or earlier copies toward a new copy', async () => {
    const { userData, copy } = await aCopiedWorkspace()
    const options = { ...SOLE, currentAppVersion: copy.manifest.madeBy.appVersion }
    expect(await retainedCopyInfo(userData, LINEAGE, options)).toMatchObject({
      id: copy.manifest.id,
    })
    await recordSuccessfulStart(userData, LINEAGE, { ...options, ownership: 'unknown' })
    expect(await retainedCopyInfo(userData, LINEAGE, options)).toMatchObject({
      id: copy.manifest.id,
    })
    await recordSuccessfulStart(userData, LINEAGE, { ...options, currentAppVersion: '0.0.9' })
    expect(await retainedCopyInfo(userData, LINEAGE, options)).toMatchObject({
      id: copy.manifest.id,
    })
    await recordSuccessfulStart(userData, LINEAGE, options)
    await recordSuccessfulStart(userData, LINEAGE, options)
    const next = await make(userData, { now: () => Date.now() + 1000 })
    await recordSuccessfulStart(userData, LINEAGE, options)
    expect(await retainedCopyInfo(userData, LINEAGE, options)).toMatchObject({
      id: next.manifest.id,
    })
  })

  it('refuses all cleanup if its start receipt is unreadable or malformed', async () => {
    const { userData, copy } = await aCopiedWorkspace({ now: () => START })
    const options = { ...SOLE, currentAppVersion: copy.manifest.madeBy.appVersion }
    await recordSuccessfulStart(userData, LINEAGE, options)
    writeFileSync(join(userData, 'backups', 'retention.json'), '{broken')
    expect(await prune(userData, LINEAGE, { ...options, warn: () => undefined })).toEqual([])
    expect(await deleteRetainedCopy(userData, LINEAGE, copy.manifest.id, options)).toBe(false)
  })

  it.each(['history-only.json', 'restore-journal.json'])(
    'never counts or deletes during %s',
    async (name) => {
      const { userData, copy } = await aCopiedWorkspace({ now: () => START })
      const options = { ...SOLE, currentAppVersion: copy.manifest.madeBy.appVersion }
      mkdirSync(join(userData, 'recovery'))
      writeFileSync(join(userData, 'recovery', name), 'restore in progress')
      await recordSuccessfulStart(userData, LINEAGE, options)
      expect(await prune(userData, LINEAGE, options)).toEqual([])
      expect(await deleteRetainedCopy(userData, LINEAGE, copy.manifest.id, options)).toBe(false)
      expect(readdirSync(join(userData, 'backups'))).not.toContain('retention.json')
    },
  )
})

describe('private capture before background v1 completion', () => {
  const optionsFor = (userData: string): MakeCheckpointOptions => ({
    userData,
    ownership: 'sole',
    appVersion: '0.2.20',
    build: 'fictional-build',
    reason: 'before-migration',
    log: () => undefined,
  })

  it('captures coupled state before writers, stays unofferable, then publishes the actual v1 hash', async () => {
    const userData = aLiveWorkspace()
    writeFileSync(join(userData, 'drafts.json'), '{"draft":"before"}')
    let hashes = 0
    const options = {
      ...optionsFor(userData),
      hashCopy: async (copy: string) => {
        hashes++
        return { kind: 'ok' as const, sha256: sha256(readFileSync(copy)) }
      },
    }
    const captured = await captureCheckpoint(options)
    const folder = join(userData, 'backups', captured.manifest.id)
    expect(hashes).toBe(0)
    expect(existsSync(join(folder, 'manifest.json'))).toBe(false)
    expect(await listOfferable(userData, LINEAGE)).toEqual([])
    writeFileSync(join(userData, 'drafts.json'), '{"draft":"after"}')
    const live = new Database(liveFile(userData))
    live.exec('CREATE TABLE only_after_capture(x)')
    live.close()
    const made = await captured.finish()
    expect(hashes).toBe(1)
    expect(made.manifest.version).toBe(1)
    expect(made.manifest.database.sha256).toBe(
      sha256(readFileSync(join(folder, 'database.sqlite'))),
    )
    expect(readFileSync(join(folder, 'drafts.json'), 'utf8')).toBe('{"draft":"before"}')
    const copy = openCheckpointForRead(join(folder, 'database.sqlite'))
    try {
      expect(
        copy.prepare("SELECT name FROM sqlite_master WHERE name='only_after_capture'").get(),
      ).toBeUndefined()
    } finally {
      copy.close()
    }
    expect((await listOfferable(userData, LINEAGE)).map(({ manifest }) => manifest.id)).toEqual([
      made.manifest.id,
    ])
  })

  const failures: ReadonlyArray<[string, Partial<MakeCheckpointOptions>, string]> = [
    [
      'hash failure',
      {
        hashCopy: async () => ({ kind: 'failed', message: 'fictional hash EIO' }),
      },
      'fictional hash EIO',
    ],
    [
      'a fault before the manifest',
      {
        beforeStep: (step) => {
          if (step === 'manifest') throw coded('EIO')
        },
      },
      'EIO',
    ],
    [
      'a manifest write failure',
      {
        fs: {
          ...nodeFs,
          open: (path, flags, mode) =>
            path.includes('manifest.json') && flags === 'wx'
              ? Promise.reject(coded('ENOSPC'))
              : nodeFs.open(path, flags, mode),
        },
      },
      'ENOSPC',
    ],
  ]

  it.each(failures)(
    'keeps private capture and previous backups after %s, then resumes without recapturing live state',
    async (_what, faults, message) => {
      const { userData, copy: previous } = await aCopiedWorkspace()
      const options = optionsFor(userData)
      const captured = await captureCheckpoint({ ...options, ...faults })
      await expect(finishReplacement(captured, options, LINEAGE)).rejects.toThrow(message)
      expect(await prune(userData, LINEAGE, SOLE)).toEqual([])
      expect(existsSync(previous.folder)).toBe(true)
      const resumed = await resumeCapturedCheckpoints(options)
      expect(resumed.map(({ manifest }) => manifest.id)).toEqual([captured.manifest.id])
      const made = await resumed[0]!.finish()
      expect(parseManifest(readFileSync(join(made.folder, 'manifest.json'), 'utf8'))).toEqual({
        ok: true,
        value: made.manifest,
      })
      expect(existsSync(join(made.folder, 'unfinished'))).toBe(false)
      expect(existsSync(previous.folder)).toBe(true)
    },
  )

  it('cancels completion without deleting the durable capture or publishing a partial manifest', async () => {
    const userData = aLiveWorkspace()
    const abort = new AbortController()
    const options = optionsFor(userData)
    const captured = await captureCheckpoint({ ...options, signal: abort.signal })
    abort.abort()
    await expect(captured.finish()).rejects.toThrow()
    const folder = join(userData, 'backups', captured.manifest.id)
    expect(existsSync(join(folder, 'database.sqlite'))).toBe(true)
    expect(existsSync(join(folder, 'manifest.json'))).toBe(false)
    expect(await listOfferable(userData, LINEAGE)).toEqual([])
    expect(await resumeCapturedCheckpoints(options)).toHaveLength(1)
  })
})
