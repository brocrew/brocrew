import { databaseContents, fullCopyFs, treeOf, sha256Of } from './lib/recovery-files'
import { registerMigrationLineageCases } from './lib/migration-lineage-cases'
import Database from 'better-sqlite3'
import { applyMigrations } from '../../src/main/db/migrate'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isIntact, listCheckpoints } from '../../src/main/recovery/checkpoint'
import { inWords } from '../../src/shared/byte-words'
import { createRecoveryService, inspect, type WorkingOn } from '../../src/main/recovery/coordinator'
import { nodeFs, type RecoveryFs } from '../../src/main/recovery/files'
import {
  backupsDir,
  databaseFile,
  gateFile,
  journalFile,
  recoveryDir,
} from '../../src/main/recovery/layout'
import { CHECKPOINT_LINE } from '../../src/main/recovery/log-lines'
import {
  BUILD_LINEAGE,
  NEWER_VERSION,
  ONE_NEWER,
  THIS_BUILD,
  THIS_VERSION,
  makeRecoveryFixture,
  checkOf,
  type RecoveryFixtureOptions,
} from './lib/recovery-fixture'
import { checkTheCopyHere } from '../helpers/check-the-copy-here'
import {
  installCoordinatorFixture,
  aBuildWithOneMoreMigration,
  aNewerWorkspace,
  aRoot,
  aWorkspace,
  owned,
} from '../helpers/coordinator-fixture'

installCoordinatorFixture()

describe('a start that opens its data', () => {
  it('opens a database this build fits, with no copy needed, and changes nothing', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const before = await treeOf(userData)
    const { deps, seen } = checkOf(userData)
    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(await treeOf(userData)).toEqual(before)
    expect(seen).toEqual({ lines: [], working: ['check'], progress: [] })
  })

  it('reads a database closed cleanly without a copy, which needs no room on the disk', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const before = await treeOf(userData)
    const { deps } = checkOf(userData, { freeBytes: () => 0 })
    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(await treeOf(userData)).toEqual(before)
  })

  it('opens a new workspace whatever the one-app check said, and makes nothing', async () => {
    const userData = join(await aRoot(), 'data')
    await mkdir(userData)
    for (const ownership of ['sole', 'unknown', 'taken'] as const) {
      expect(await inspect(checkOf(userData, owned(ownership)).deps)).toEqual({
        kind: 'open',
        checkpoint: 'not-needed',
      })
    }
    expect(await readdir(userData)).toEqual([])
  })

  it('leaves the copies already kept as they are', async () => {
    const userData = await aWorkspace({
      migrations: THIS_BUILD,
      checkpoints: [THIS_BUILD, THIS_BUILD],
    })
    const before = await treeOf(backupsDir(userData))
    expect(await inspect(checkOf(userData).deps)).toEqual({
      kind: 'open',
      checkpoint: 'not-needed',
    })
    expect(await treeOf(backupsDir(userData))).toEqual(before)
  })

  it('makes no copy at either packaged start when no migration is pending', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const { deps, seen } = checkOf(userData, { packaged: true })
    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(seen.lines).toEqual([])
    expect(await listCheckpoints(userData)).toEqual([])
  })
})

describe('a copy before a migration', () => {
  const now = Date.UTC(2026, 9, 16, 12)
  const day = 24 * 60 * 60 * 1000
  const dated = (daysAgo: number) => ({
    migrations: THIS_BUILD,
    createdAt: new Date(now - daysAgo * day).toISOString(),
  })
  /** The bytes the database copy needs, less what the copies it replaces give back. */
  const stillNeeded = async (userData: string): Promise<number> => {
    const bytes = (await stat(databaseFile(userData))).size
    const copies = await listCheckpoints(userData)
    const retiring = copies.reduce(
      (sum, { manifest }) =>
        sum +
        manifest.database.bytes +
        manifest.files.reduce((total, file) => total + (file.present ? file.bytes : 0), 0),
      0,
    )
    return Math.ceil(bytes * 1.1) + 64 * 1024 * 1024 - retiring
  }
  const noRoom = async (userData: string): Promise<string> =>
    `BroCrew needs about ${inWords(await stillNeeded(userData))} more space to replace its recovery copy. Existing recovery files were kept.`
  /** The window's line names the space the copy needs and the space that is free (none here). */
  const noRoomSummary = async (userData: string): Promise<string> =>
    `Not enough free disk space: about ${inWords(await stillNeeded(userData))} needed, 0 MB free. Free some space, then open BroCrew again.`

  const workspaceWithCopies = async (checkpoints: RecoveryFixtureOptions['checkpoints']) => {
    const userData = join(await aRoot(), 'data')
    const fixture = await makeRecoveryFixture(userData, {
      migrations: THIS_BUILD,
      checkpoints,
      now,
    })
    return { userData, fixture }
  }
  const checkingWithoutRoom = async (userData: string) =>
    checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      now: () => now,
      fs: fullCopyFs,
      freeBytes: () => 0,
    })

  it('frees legacy surplus for the replacement while preserving unrelated copies', async () => {
    const userData = join(await aRoot(), 'data')
    const fixture = await makeRecoveryFixture(userData, {
      migrations: THIS_BUILD,
      checkpoints: [
        { ...dated(11), appVersion: '0.2.0' },
        { ...dated(10), fault: 'another-workspace' },
        dated(9),
        dated(2),
        dated(1),
      ],
      now,
    })
    const oldest = fixture.checkpoints[2]!
    const newest = fixture.checkpoints[4]!
    const needed = Math.ceil((await stat(databaseFile(userData))).size * 1.1) + 64 * 1024 * 1024
    const { deps } = checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      now: () => now,
      fs: fullCopyFs,
      freeBytes: () => (existsSync(oldest.dir) ? needed - 1 : 1_000_000_000),
    })

    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'made' })
    expect(existsSync(oldest.dir)).toBe(false)
    expect(existsSync(newest.dir)).toBe(false)
    expect(existsSync(fixture.checkpoints[0]!.dir), 'a newer build').toBe(true)
    expect(existsSync(fixture.checkpoints[1]!.dir), 'another workspace').toBe(true)
    expect(
      (await listCheckpoints(userData)).filter(
        ({ manifest }) => manifest.madeBy.appVersion === THIS_VERSION,
      ),
    ).toHaveLength(1)
    expect(
      await isIntact(
        (await listCheckpoints(userData)).find(
          ({ manifest }) => manifest.madeBy.appVersion === THIS_VERSION,
        )!,
      ),
    ).toBe(true)
  })

  it('admits a workspace bigger than the free space when its compressed copy fits', async () => {
    const { userData } = await workspaceWithCopies([])
    // 150 MB of data that compresses well: more than the 140 MB free, much less once compressed.
    const db = new Database(databaseFile(userData))
    db.exec('CREATE TABLE padding (b BLOB)')
    const pad = db.prepare('INSERT INTO padding VALUES (zeroblob(1048576))')
    for (let mb = 0; mb < 150; mb++) pad.run()
    db.close()
    const bytes = (await stat(databaseFile(userData))).size
    const free = 140 * 1024 * 1024
    expect(bytes).toBeGreaterThan(free)
    const { deps } = checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      now: () => now,
      fs: fullCopyFs,
      freeBytes: () => free,
    })

    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'made' })
    const [made] = await listCheckpoints(userData)
    expect(made!.manifest.database.bytes).toBeLessThan(free)
  })

  it('a short preliminary budget keeps every recovery copy and the live data unchanged', async () => {
    const { userData } = await workspaceWithCopies([dated(9), dated(2), dated(1)])
    const before = await treeOf(userData)
    const { deps } = await checkingWithoutRoom(userData)
    expect(await inspect(deps)).toMatchObject({ kind: 'failed', reason: 'checkpoint-failed' })
    expect(await treeOf(userData)).toEqual(before)
    expect(await listCheckpoints(userData)).toHaveLength(3)
  })

  it.each([1, 3])(
    'reports insufficient room while preserving all %i rollback copies',
    async (count) => {
      const { userData, fixture } = await workspaceWithCopies(
        [dated(9), dated(2), dated(1)].slice(0, count),
      )
      const { deps } = await checkingWithoutRoom(userData)

      expect(await inspect(deps)).toEqual({
        kind: 'failed',
        reason: 'checkpoint-failed',
        canRetry: true,
        detail: await noRoom(userData),
        summary: await noRoomSummary(userData),
      })
      for (const checkpoint of fixture.checkpoints) expect(existsSync(checkpoint.dir)).toBe(true)
      expect((await listCheckpoints(userData)).map(({ manifest }) => manifest.id)).toEqual(
        [...fixture.checkpoints].reverse().map(({ id }) => id),
      )
    },
  )

  it.each(['copy', 'verify', 'files', 'manifest'] as const)(
    'keeps every old copy through replacement step %s and keeps live data if that step stops',
    async (stoppedAt) => {
      const userData = join(await aRoot(), 'data')
      const fixture = await makeRecoveryFixture(userData, {
        migrations: THIS_BUILD,
        checkpoints: [
          dated(12),
          dated(9),
          { ...dated(2), fault: 'copy-changed' },
          { ...dated(1), fault: 'copy-changed' },
        ],
        now,
      })
      const fallback = fixture.checkpoints[1]!
      const before = databaseContents(databaseFile(userData))
      const checked = { folder: fallback.dir, manifest: fallback.manifest }
      expect(await isIntact(checked)).toBe(true)
      const reached: { step: string; fallbackExists: boolean }[] = []
      const { deps, seen } = checkOf(userData, {
        buildMigrationsFolder: await aBuildWithOneMoreMigration(),
        verifyCopy: checkTheCopyHere,
        now: () => now,
        freeBytes: () => 1_000_000_000,
        beforeCheckpointStep: (step) => {
          reached.push({ step, fallbackExists: existsSync(fallback.dir) })
          if (step === stoppedAt) throw new Error('the synthetic replacement stopped')
        },
      })

      expect(await inspect(deps)).toEqual({
        kind: 'failed',
        reason: 'checkpoint-failed',
        canRetry: true,
        detail: expect.stringContaining('the synthetic replacement stopped'),
      })
      expect(reached.at(-1)?.step).toBe(stoppedAt)
      expect(reached.every(({ fallbackExists }) => fallbackExists)).toBe(true)
      expect(await isIntact(checked)).toBe(true)
      expect(databaseContents(databaseFile(userData))).toEqual(before)
      for (const checkpoint of fixture.checkpoints) expect(existsSync(checkpoint.dir)).toBe(true)
      expect(await listCheckpoints(userData)).toHaveLength(4)
      expect(seen.lines).not.toContain(CHECKPOINT_LINE)
    },
  )

  it('keeps the only compatible verified copy on low space beside newer unusable copies', async () => {
    const userData = join(await aRoot(), 'data')
    const fixture = await makeRecoveryFixture(userData, {
      migrations: THIS_BUILD,
      checkpoints: [
        dated(10),
        { ...dated(3), appVersion: '0.2.0' },
        { ...dated(2), fault: 'another-workspace' },
        { ...dated(1), fault: 'copy-changed' },
      ],
      now,
    })
    const only = fixture.checkpoints[0]!
    const checked = { folder: only.dir, manifest: only.manifest }
    const before = await treeOf(backupsDir(userData))
    expect(await isIntact(checked)).toBe(true)
    const { deps, seen } = checkOf(userData, {
      packaged: true,
      appVersion: '0.1.1',
      now: () => now,
      freeBytes: () => 0,
    })

    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(await treeOf(backupsDir(userData))).toEqual(before)
    expect(await isIntact(checked)).toBe(true)
    expect(seen.lines).not.toContain(CHECKPOINT_LINE)
  })

  it('is made and checked before a pending migration, said once, and the data is unchanged', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const live = databaseContents(databaseFile(userData))
    const { deps, seen } = checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
    })
    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'made' })
    expect(seen.lines).toEqual([CHECKPOINT_LINE])
    expect(seen.working).toEqual(['check', 'checkpoint'])
    const last = seen.progress.at(-1)
    expect(last?.[0]).toBe(last?.[1])
    expect(databaseContents(databaseFile(userData))).toEqual(live)
    const [made] = await listCheckpoints(userData)
    expect(made?.manifest.reason).toBe('before-migration')
    expect(made?.manifest.database.migrations).toHaveLength(THIS_BUILD)
  })

  it('the real migrator rolls back a write when its second statement fails and keeps its checkpoint intact', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const before = new Database(databaseFile(userData))
    before.exec("CREATE TABLE rollback_probe (x TEXT); INSERT INTO rollback_probe VALUES ('kept')")
    before.close()
    const buildMigrationsFolder = await aBuildWithOneMoreMigration()
    const tag = `${String(BUILD_LINEAGE.length).padStart(4, '0')}_one_more`
    await writeFile(
      join(buildMigrationsFolder, `${tag}.sql`),
      `INSERT INTO rollback_probe VALUES (migration_wrote('interrupted'));
--> statement-breakpoint
SELECT * FROM no_such_migration_table;`,
    )
    const { deps } = checkOf(userData, { buildMigrationsFolder })
    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'made' })
    const [checkpoint] = await listCheckpoints(userData)
    expect(checkpoint).toBeDefined()
    const copyBefore = await sha256Of(join(checkpoint!.folder, 'database.sqlite'))
    const db = new Database(databaseFile(userData))
    let writes = 0
    db.function('migration_wrote', (value) => {
      writes++
      return value
    })
    const snapshot = () => ({
      rows: db.prepare('SELECT * FROM rollback_probe').all(),
      schema: db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),
      journal: db.prepare('SELECT * FROM __drizzle_migrations ORDER BY id').all(),
    })
    const prior = snapshot()
    try {
      expect(() => applyMigrations(db, buildMigrationsFolder)).toThrow('no_such_migration_table')
      expect(writes).toBe(1)
      expect(snapshot()).toEqual(prior)
      expect(db.inTransaction).toBe(false)
    } finally {
      db.close()
    }
    expect(await isIntact(checkpoint!)).toBe(true)
    expect(await sha256Of(join(checkpoint!.folder, 'database.sqlite'))).toBe(copyBefore)
  })

  it('is made once by a release: a retry after a failed migration reuses it', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const { deps, seen } = checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      packaged: true,
    })
    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'made' })
    expect(await inspect(deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(seen.lines).toEqual([CHECKPOINT_LINE])
    expect(await listCheckpoints(userData)).toHaveLength(1)
  })

  it('is made once by a build that is not packaged, known by its commit', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const buildMigrationsFolder = await aBuildWithOneMoreMigration()
    const { deps, seen } = checkOf(userData, { buildMigrationsFolder, build: 'b7c1d2e' })
    const service = createRecoveryService(deps)
    expect(await service.inspect()).toEqual({ kind: 'open', checkpoint: 'made' })
    expect(await service.retry()).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(await inspect(deps), 'the start after a relaunch').toEqual({
      kind: 'open',
      checkpoint: 'not-needed',
    })
    expect(seen.lines).toEqual([CHECKPOINT_LINE])
    const [made, ...more] = await listCheckpoints(userData)
    expect(more).toEqual([])
    expect(made?.manifest.madeBy).toEqual({ appVersion: THIS_VERSION, build: 'b7c1d2e' })

    const another = checkOf(userData, { buildMigrationsFolder, build: 'a0a0a0a' })
    expect(await inspect(another.deps), 'another commit').toEqual({
      kind: 'open',
      checkpoint: 'made',
    })
  })

  it('says it is working before reading WAL directly or hashing a copy to reuse', async () => {
    const events: string[] = []
    const recording: RecoveryFs = {
      ...nodeFs,
      copyFile: (from, to, mode) => {
        events.push(`copy ${to}`)
        return nodeFs.copyFile(from, to, mode)
      },
      cloneFile: (from, to, signal, beforeFullCopy) => {
        events.push(`copy ${to}`)
        return nodeFs.cloneFile(from, to, signal, beforeFullCopy)
      },
      open: (path, flags, mode) => {
        if (path.includes(`${sep}backups${sep}`) && path.endsWith('database.sqlite')) {
          events.push(`read ${path}`)
        }
        return nodeFs.open(path, flags, mode)
      },
    }
    const said = (what: WorkingOn): number => events.push(`working ${what}`)

    const crashed = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [], crashed: true })
    const first = checkOf(crashed, { fs: recording, working: said })
    expect(await inspect(first.deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(events[0]).toBe('working check')
    expect(events.some((event) => event.startsWith('copy '))).toBe(false)

    events.length = 0
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const reusing = checkOf(userData, {
      fs: recording,
      working: said,
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      packaged: true,
    })
    expect(await inspect(reusing.deps)).toEqual({ kind: 'open', checkpoint: 'made' })
    events.length = 0
    expect(await inspect(reusing.deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(events[0]).toBe('working check')
    expect(events.some((event) => event.startsWith('read '))).toBe(true)
  })

  it('reads crash-left committed WAL even when the disk has no room for a copy', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [], crashed: true })
    const before = await treeOf(userData)
    const noClones: RecoveryFs = {
      ...nodeFs,
      cloneFile: () =>
        Promise.reject(Object.assign(new Error('ENOTSUP: no clones'), { code: 'ENOTSUP' })),
    }
    const verdict = await inspect(checkOf(userData, { fs: noClones, freeBytes: () => 0 }).deps)
    expect(verdict).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    expect(await treeOf(userData)).toEqual(before)
  })

  it('that cannot be made refuses the start, says why, and leaves the folder as it was', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const before = await treeOf(userData)
    const { deps, seen } = checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      fs: fullCopyFs,
      freeBytes: () => 0,
    })
    const verdict = await inspect(deps)
    expect(verdict).toMatchObject({ kind: 'failed', reason: 'checkpoint-failed', canRetry: true })
    expect(verdict.kind === 'failed' ? verdict.detail : '').toMatch(
      /needs about .* more space.*Existing recovery files were kept/,
    )
    expect(seen.lines).toEqual([])
    expect(await treeOf(userData)).toEqual(before)
  })
})

describe('a database a newer build migrated', () => {
  it('is refused, with the copy this build can open and the version that moved it', async () => {
    const root = await aRoot()
    const userData = join(root, 'data')
    const fixture = await makeRecoveryFixture(userData, {
      migrations: ONE_NEWER,
      checkpoints: [THIS_BUILD, THIS_BUILD, ONE_NEWER],
    })
    const before = await treeOf(userData)
    const offered = fixture.checkpoints[1]
    if (offered === undefined) throw new Error('the fixture made no second copy')
    expect(await inspect(checkOf(userData).deps)).toEqual({
      kind: 'newer',
      workspace: userData,
      newer: {
        inTheDatabase: ONE_NEWER,
        inTheBuild: THIS_BUILD,
        madeBy: { appVersion: NEWER_VERSION },
      },
      offers: {
        id: offered.id,
        createdAt: offered.manifest.createdAt,
        bytes: offered.manifest.database.bytes,
      },
    })
    expect(await treeOf(userData)).toEqual(before)
  })

  it('names the version from the copy it made before migrating, when it made no other', async () => {
    const userData = await aWorkspace({
      migrations: ONE_NEWER,
      checkpoints: [THIS_BUILD, THIS_BUILD],
    })
    const verdict = await inspect(checkOf(userData).deps)
    expect(verdict).toMatchObject({
      kind: 'newer',
      newer: { madeBy: { appVersion: NEWER_VERSION } },
    })
  })

  it('does not offer a copy whose bytes changed; it offers the next whole one', async () => {
    const root = await aRoot()
    const userData = join(root, 'data')
    const fixture = await makeRecoveryFixture(userData, {
      migrations: ONE_NEWER,
      checkpoints: [THIS_BUILD, { migrations: THIS_BUILD, fault: 'copy-changed' }, ONE_NEWER],
    })
    const verdict = await inspect(checkOf(userData).deps)
    expect(verdict.kind === 'newer' ? verdict.offers?.id : null).toBe(fixture.checkpoints[0]?.id)
  })

  it('offers nothing when no copy this build can open is kept, and names no version without one', async () => {
    const onlyNewer = await aWorkspace({ migrations: ONE_NEWER, checkpoints: [ONE_NEWER] })
    expect(await inspect(checkOf(onlyNewer).deps)).toMatchObject({
      kind: 'newer',
      newer: { madeBy: { appVersion: NEWER_VERSION } },
      offers: null,
    })
    const none = await aWorkspace({ migrations: ONE_NEWER, checkpoints: [] })
    expect(await inspect(checkOf(none).deps)).toMatchObject({
      kind: 'newer',
      newer: { inTheDatabase: ONE_NEWER, inTheBuild: THIS_BUILD, madeBy: null },
      offers: null,
    })
  })
})

describe('a start that cannot read what it needs fails closed', () => {
  it('refuses a database it cannot read, and writes nothing', async () => {
    const userData = join(await aRoot(), 'data')
    await mkdir(userData)
    await writeFile(databaseFile(userData), Buffer.alloc(8192, 0x5a))
    const before = await treeOf(userData)
    const verdict = await inspect(checkOf(userData).deps)
    expect(verdict).toMatchObject({ kind: 'failed', reason: 'database-unreadable', canRetry: true })
    expect(verdict.kind === 'failed' ? verdict.detail : '').toMatch(/not a SQLite database/)
    expect(await treeOf(userData)).toEqual(before)
  })

  it('refuses tables with no migration record, which no migrator made', async () => {
    const userData = join(await aRoot(), 'data')
    await mkdir(userData)
    const db = new Database(databaseFile(userData))
    db.exec('CREATE TABLE somebody_elses (x)')
    db.close()
    const before = await treeOf(userData)
    expect(await inspect(checkOf(userData).deps)).toMatchObject({
      kind: 'failed',
      reason: 'database-unreadable',
    })
    expect(await treeOf(userData)).toEqual(before)
  })

  registerMigrationLineageCases({ aWorkspace, checkOf, treeOf })

  it('refuses a -wal with no database beside it, rather than make a new one it would take in', async () => {
    const userData = join(await aRoot(), 'data')
    await mkdir(userData)
    await writeFile(`${databaseFile(userData)}-wal`, Buffer.alloc(4096, 1))
    const verdict = await inspect(checkOf(userData).deps)
    expect(verdict).toMatchObject({
      kind: 'failed',
      reason: 'database-unreadable',
      canRetry: false,
    })
    expect(await readdir(userData)).toEqual(['brobot2.sqlite-wal'])
  })

  it('refuses a restore record it cannot read, whatever the one-app check said, and touches nothing', async () => {
    const userData = await aNewerWorkspace()
    await mkdir(recoveryDir(userData))
    await writeFile(journalFile(userData), '{ "format": "brobot-restore", "version": 1')
    const before = await treeOf(userData)
    for (const ownership of ['sole', 'unknown'] as const) {
      const verdict = await inspect(checkOf(userData, owned(ownership)).deps)
      expect(verdict).toMatchObject({
        kind: 'failed',
        reason: 'recovery-unreadable',
        canRetry: false,
      })
      expect(verdict.kind === 'failed' ? verdict.detail : '').toMatch(/not JSON/)
    }
    expect(await treeOf(userData)).toEqual(before)
  })

  it('offers a retry when a record could not be read, which may pass; never when it does not parse', async () => {
    const userData = await aNewerWorkspace({ gate: true })
    const failing = (path: string): RecoveryFs => ({
      ...nodeFs,
      readFile: (file) =>
        file === path
          ? Promise.reject(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }))
          : nodeFs.readFile(file),
    })
    const before = await treeOf(userData)
    expect(
      await inspect({ ...checkOf(userData).deps, fs: failing(gateFile(userData)) }),
    ).toMatchObject({ kind: 'failed', reason: 'recovery-unreadable', canRetry: true })
    await writeFile(journalFile(userData), '{}')
    expect(
      await inspect({ ...checkOf(userData).deps, fs: failing(journalFile(userData)) }),
    ).toMatchObject({ kind: 'failed', reason: 'recovery-unreadable', canRetry: true })
    expect(await inspect(checkOf(userData).deps)).toMatchObject({
      kind: 'failed',
      reason: 'recovery-unreadable',
      canRetry: false,
    })
    await rm(journalFile(userData))
    expect(await treeOf(userData)).toEqual(before)
  })

  it('refuses a history-only record it cannot read, or of a later version, and touches nothing', async () => {
    const userData = await aNewerWorkspace({ gate: true })
    const gate = JSON.parse(await readFile(gateFile(userData), 'utf8')) as Record<string, unknown>
    for (const text of ['not json', JSON.stringify({ ...gate, version: 2 })]) {
      await writeFile(gateFile(userData), text)
      const before = await treeOf(userData)
      expect(await inspect(checkOf(userData).deps)).toMatchObject({
        kind: 'failed',
        reason: 'recovery-unreadable',
        canRetry: false,
      })
      expect(await treeOf(userData)).toEqual(before)
    }
  })
})
