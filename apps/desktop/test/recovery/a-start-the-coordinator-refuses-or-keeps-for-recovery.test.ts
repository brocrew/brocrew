import { expectCapturedConversations } from './lib/captured-conversations'
import { treeOf, sha256Of, openCheckpointForRead } from './lib/recovery-files'
import Database from 'better-sqlite3'
import { appendFile, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StartupVerdict } from '../../src/shared/recovery'
import {
  isIntact,
  listCheckpoints,
  captureCheckpoint,
  prune,
} from '../../src/main/recovery/checkpoint'
import { buildLineage } from '../../src/main/recovery/database-facts'
import {
  createRecoveryService,
  faultsFromSwitch,
  keepsTheRecoveryWindow,
  KEEP_RECOVERY_WINDOW_SWITCH,
  hooksFor,
  inspect,
  whyItDidNotStart,
  type Ownership,
} from '../../src/main/recovery/coordinator'
import { errorCode, nodeFs, type RecoveryFs } from '../../src/main/recovery/files'
import { backupsDir, databaseFile, journalFile, manifestFile } from '../../src/main/recovery/layout'
import {
  BUILD_LINEAGE,
  MIGRATIONS_FOLDER,
  ONE_NEWER,
  THIS_BUILD,
  THIS_VERSION,
  makeRecoveryFixture,
  checkOf,
} from './lib/recovery-fixture'
import { checkTheCopyHere } from '../helpers/check-the-copy-here'
import {
  installCoordinatorFixture,
  aBuildWithOneMoreMigration,
  aNewerWorkspace,
  aRoot,
  aWorkspace,
  notTheOnlyApp,
  owned,
  quiet,
  withFaults,
} from '../helpers/coordinator-fixture'

/**
 * The recovery coordinator: starts it refuses, the recovery window and its service, and the
 * copies a migration resumes. Split from `recovery/coordinator.test.ts` with every test name unchanged.
 */

installCoordinatorFixture()

describe('a restored copy behind the history-only gate', () => {
  it('opens read-only while the database is the copy the gate names', async () => {
    const root = await aRoot()
    const userData = join(root, 'data')
    const fixture = await makeRecoveryFixture(userData, {
      migrations: ONE_NEWER,
      checkpoints: [THIS_BUILD, ONE_NEWER],
      gate: true,
    })
    const before = await treeOf(userData)
    expect(await inspect(checkOf(userData).deps)).toEqual({
      kind: 'history-only',
      gate: fixture.restore?.gate,
      database: databaseFile(userData),
    })
    expect(await treeOf(userData)).toEqual(before)
  })

  it('is replaced-outside when the database is not that copy, and nothing is touched', async () => {
    const root = await aRoot()
    const userData = join(root, 'data')
    const fixture = await makeRecoveryFixture(userData, {
      migrations: ONE_NEWER,
      checkpoints: [THIS_BUILD, ONE_NEWER],
      gate: true,
    })
    const createdAt = fixture.restore?.gate?.checkpointCreatedAt
    await appendFile(databaseFile(userData), Buffer.alloc(16, 0))
    const before = await treeOf(userData)
    const verdict = await inspect(checkOf(userData).deps)
    expect(verdict).toMatchObject({
      kind: 'failed',
      reason: 'replaced-outside',
      canRetry: false,
      where: 'gate',
      checkpointCreatedAt: createdAt,
    })
    expect(await treeOf(userData)).toEqual(before)
  })

  it('is replaced-outside when a sidecar sits beside the copy, which is one file', async () => {
    const userData = await aNewerWorkspace({ gate: true })
    await writeFile(`${databaseFile(userData)}-wal`, Buffer.alloc(32, 1))
    const before = await treeOf(userData)
    expect(await inspect(checkOf(userData).deps)).toMatchObject({
      kind: 'failed',
      reason: 'replaced-outside',
      where: 'gate',
    })
    expect(await treeOf(userData)).toEqual(before)
  })
})

describe('only the sole app on the folder changes its data', () => {
  for (const ownership of ['unknown', 'taken'] as const) {
    it(`refuses a copy when the one-app check said ${ownership}, and makes nothing`, async () => {
      const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
      const before = await treeOf(userData)
      const { deps, seen } = checkOf(userData, {
        ...owned(ownership),
        buildMigrationsFolder: await aBuildWithOneMoreMigration(),
        verifyCopy: checkTheCopyHere,
      })
      expect(await inspect(deps)).toEqual(notTheOnlyApp(ownership))
      expect(seen.lines).toEqual([])
      expect(await treeOf(userData)).toEqual(before)
    })

    it(`refuses a migration when it said ${ownership}, even with a copy made before it kept`, async () => {
      const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
      const buildMigrationsFolder = await aBuildWithOneMoreMigration()
      const made = checkOf(userData, { buildMigrationsFolder, packaged: true })
      expect(await inspect(made.deps)).toEqual({ kind: 'open', checkpoint: 'made' })
      const before = await treeOf(userData)
      const { deps } = checkOf(userData, {
        ...owned(ownership),
        buildMigrationsFolder,
        packaged: true,
      })
      expect(await inspect(deps)).toEqual(notTheOnlyApp(ownership))
      expect(await treeOf(userData)).toEqual(before)
      expect(await inspect(made.deps)).toEqual({ kind: 'open', checkpoint: 'not-needed' })
    })

    it(`lets no old copy go when it said ${ownership}`, async () => {
      const userData = await aWorkspace({
        migrations: THIS_BUILD,
        checkpoints: [THIS_BUILD, THIS_BUILD, THIS_BUILD, THIS_BUILD, THIS_BUILD],
      })
      const before = await treeOf(userData)
      const lineage = await buildLineage(MIGRATIONS_FOLDER)
      expect(await prune(userData, lineage, { ownership, warn: () => undefined })).toEqual([])
      expect(await treeOf(userData)).toEqual(before)
    })

    it(`refuses a restore, and settling an unfinished one, when it said ${ownership}`, async () => {
      const newer = await aNewerWorkspace()
      const service = createRecoveryService(checkOf(newer, owned(ownership)).deps)
      const verdict = await service.inspect()
      if (verdict.kind !== 'newer' || verdict.offers === null) throw new Error('nothing offered')
      const before = await treeOf(newer)
      expect(await service.restore(verdict.offers.id, quiet)).toEqual(notTheOnlyApp(ownership))
      expect(await treeOf(newer)).toEqual(before)

      const unfinished = await aNewerWorkspace({ journalAt: 'moving' })
      const left = await treeOf(unfinished)
      expect(await inspect(checkOf(unfinished, owned(ownership)).deps)).toMatchObject({
        kind: 'failed',
        reason: 'not-the-only-app-on-this-folder',
        ownership,
      })
      expect(await treeOf(unfinished)).toEqual(left)
    })
  }
})

describe('a start the one-app check could not decide', () => {
  it('may be tried again, and the try asks the check again', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const answers: Ownership[] = ['unknown', 'sole']
    const service = createRecoveryService(
      checkOf(userData, {
        buildMigrationsFolder: await aBuildWithOneMoreMigration(),
        verifyCopy: checkTheCopyHere,
        ownership: () => Promise.resolve(answers.shift() ?? 'unknown'),
      }).deps,
    )
    const first = await service.inspect()
    expect(first).toEqual(notTheOnlyApp('unknown'))
    expect(whyItDidNotStart(first)).toMatch(/may be using this workspace/)
    expect(await service.retry()).toEqual({ kind: 'open', checkpoint: 'made' })
  })

  it('says another BroBot has the workspace open when the check said so', () => {
    expect(whyItDidNotStart(notTheOnlyApp('taken'))).toBe(
      'Another copy of BroCrew has this workspace open.',
    )
  })
})

describe('the recovery window’s service', () => {
  it('restores the offered copy into a history-only start, and returns to the newer data', async () => {
    const userData = await aNewerWorkspace({ drafts: true })
    const newerDatabase = await sha256Of(databaseFile(userData))
    const service = createRecoveryService(checkOf(userData).deps)
    const first = await service.inspect()
    if (first.kind !== 'newer' || first.offers === null) throw new Error('nothing offered')

    const ticks: number[] = []
    const restored = await service.restore(first.offers.id, (done) => ticks.push(done))
    expect(restored).toMatchObject({
      kind: 'history-only',
      gate: { checkpointId: first.offers.id, checkpointCreatedAt: first.offers.createdAt },
      database: databaseFile(userData),
    })
    expect(ticks.length).toBeGreaterThan(1)
    expect(await service.inspect()).toEqual(restored)

    expect(await service.returnToNewer(quiet)).toEqual(first)
    expect(await sha256Of(databaseFile(userData))).toBe(newerDatabase)
  })

  it('settles a restore a fault stopped part way, at once: one past its journal is finished', async () => {
    const userData = await aNewerWorkspace()
    const service = withFaults(checkOf(userData).deps, { at: 'installed', error: 'EBUSY' })
    const first = await service.inspect()
    if (first.kind !== 'newer' || first.offers === null) throw new Error('nothing offered')
    expect(await service.restore(first.offers.id, quiet)).toMatchObject({ kind: 'history-only' })
  })

  it('says a restore that stopped before its journal changed nothing, and may be tried again', async () => {
    const userData = await aNewerWorkspace()
    const service = withFaults(checkOf(userData).deps, { at: 'staged', error: 'ENOSPC' })
    const first = await service.inspect()
    if (first.kind !== 'newer' || first.offers === null) throw new Error('nothing offered')
    const before = await treeOf(userData)
    const verdict = await service.restore(first.offers.id, quiet)
    expect(verdict).toMatchObject({
      kind: 'failed',
      reason: 'restore-failed',
      during: 'restore',
      canRetry: true,
    })
    expect(verdict.kind === 'failed' ? verdict.detail : '').toMatch(/ENOSPC/)
    expect(await treeOf(userData)).toEqual(before)
    expect(await service.retry()).toEqual(first)
  })

  it('stops a copy at the step a fault names, and after it when asked', async () => {
    const userData = await aWorkspace({ migrations: THIS_BUILD, checkpoints: [] })
    const buildMigrationsFolder = await aBuildWithOneMoreMigration()
    for (const faults of [{ at: 'copy' }, { at: 'files', after: true }] as const) {
      const service = withFaults(checkOf(userData, { buildMigrationsFolder }).deps, faults)
      expect(await service.inspect()).toMatchObject({ kind: 'failed', reason: 'checkpoint-failed' })
      expect(await listCheckpoints(userData)).toEqual([])
    }
  })

  it('stops a restore after a step’s work, before its journal names it, and settles it at once', async () => {
    for (const at of ['staged', 'gate-installed', 'moving', 'installed', 'done'] as const) {
      const userData = await aNewerWorkspace()
      const service = withFaults(checkOf(userData).deps, { at, after: true, error: 'EACCES' })
      const first = await service.inspect()
      if (first.kind !== 'newer' || first.offers === null) throw new Error('nothing offered')
      const settled = await service.restore(first.offers.id, quiet)
      expect(['history-only', 'failed']).toContain(settled.kind)
      if (settled.kind === 'failed') expect(settled).toMatchObject({ reason: 'restore-failed' })
      await expect(stat(journalFile(userData))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  })

  it('stops a restore just after one file’s rename, and settles it at once', async () => {
    const userData = await aNewerWorkspace({ drafts: true })
    const newerDatabase = await sha256Of(databaseFile(userData))
    for (const at of [
      { move: 'brobot2.sqlite', to: 'aside' },
      { move: 'drafts.json', to: 'aside' },
      { move: 'brobot2.sqlite', to: 'live' },
    ] as const) {
      const service = withFaults(checkOf(userData).deps, { at, error: 'EBUSY' })
      const first = await service.inspect()
      if (first.kind !== 'newer' || first.offers === null) throw new Error('nothing offered')
      expect(await service.restore(first.offers.id, quiet)).toMatchObject({ kind: 'history-only' })
      await expect(stat(journalFile(userData))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await service.returnToNewer(quiet)).toEqual(first)
      expect(await sha256Of(databaseFile(userData))).toBe(newerDatabase)
    }
  })

  it('carries each fault on the hook its point is reached by, and fires it once', () => {
    expect(Object.keys(hooksFor({ at: 'staged' }))).toEqual(['beforeStep'])
    expect(Object.keys(hooksFor({ at: 'staged', after: true }))).toEqual(['afterStep'])
    expect(Object.keys(hooksFor({ at: { move: 'brobot2.sqlite', to: 'aside' } }))).toEqual([
      'afterMove',
    ])
    expect(Object.keys(hooksFor({ at: 'copy' }))).toEqual(['beforeCheckpointStep'])
    expect(() => hooksFor({ at: 'manifest', after: true })).toThrow(/no step after/)
    const { beforeStep } = hooksFor({ at: 'moving', error: 'ENOSPC' })
    let thrown: unknown = null
    try {
      beforeStep?.('moving')
    } catch (error) {
      thrown = error
    }
    expect(errorCode(thrown)).toBe('ENOSPC')
    expect(() => beforeStep?.('moving')).not.toThrow()
  })

  it('refuses a return whose set-aside data changed outside BroBot, as changed outside, and touches nothing', async () => {
    const userData = await aNewerWorkspace({ crashed: true })
    const service = createRecoveryService(checkOf(userData).deps)
    const first = await service.inspect()
    if (first.kind !== 'newer' || first.offers === null) throw new Error('nothing offered')
    const restored = await service.restore(first.offers.id, quiet)
    if (restored.kind !== 'history-only') throw new Error(`restored to ${restored.kind}`)
    const preserved = join(userData, ...restored.gate.preserved.split('/'))
    expect(await readdir(preserved)).toContain('database.sqlite-wal')
    await rm(join(preserved, 'database.sqlite-wal'))
    const before = await treeOf(userData)

    const verdict = await service.returnToNewer(quiet)

    expect(verdict).toMatchObject({
      kind: 'failed',
      reason: 'replaced-outside',
      canRetry: false,
      where: 'gate',
      checkpointCreatedAt: restored.gate.checkpointCreatedAt,
    })
    expect(verdict.kind === 'failed' ? verdict.detail : '').toContain('database.sqlite-wal')
    expect(await treeOf(userData)).toEqual(before)
    expect(await service.inspect(), 'the restored copy stays readable').toEqual(restored)
  })

  it('says once why a restore it could not undo stopped, and leaves the rest to the next start', async () => {
    const userData = await aNewerWorkspace()
    let intoPlace = 0
    const stuck: RecoveryFs = {
      ...nodeFs,
      rename: (from, to) => {
        if (!to.endsWith(`${sep}brobot2.sqlite`)) return nodeFs.rename(from, to)
        intoPlace += 1
        return Promise.reject(Object.assign(new Error('EXDEV: another disk'), { code: 'EXDEV' }))
      },
    }
    const service = createRecoveryService(checkOf(userData, { fs: stuck }).deps)
    const first = await service.inspect()
    if (first.kind !== 'newer' || first.offers === null) throw new Error('nothing offered')

    const verdict = await service.restore(first.offers.id, quiet)

    expect(verdict).toMatchObject({
      kind: 'failed',
      reason: 'restore-failed',
      during: 'restore',
      canRetry: false,
    })
    const detail = verdict.kind === 'failed' ? (verdict.detail ?? '') : ''
    expect(detail).toContain('could not put brobot2.sqlite back')
    expect(detail).toContain('another disk')
    expect(detail).toContain('tries again the next time it starts')
    expect(intoPlace, 'once forward and once back, and not again at once').toBe(2)
    await expect(stat(journalFile(userData))).resolves.toBeDefined()

    expect(await inspect(checkOf(userData).deps), 'the next start').toMatchObject({
      kind: 'history-only',
    })
    await expect(stat(journalFile(userData))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('refuses to restore a copy it does not keep, and changes nothing', async () => {
    const userData = await aNewerWorkspace()
    const service = createRecoveryService(checkOf(userData).deps)
    const before = await treeOf(userData)
    expect(await service.restore('not-a-copy', quiet)).toMatchObject({
      kind: 'failed',
      reason: 'restore-failed',
      canRetry: false,
    })
    expect(await treeOf(userData)).toEqual(before)
  })
})

describe('a database this build fits, with a recovery record beside it', () => {
  it('never opens normally while a history-only gate stands', async () => {
    const userData = await aWorkspace({
      migrations: THIS_BUILD,
      checkpoints: [THIS_BUILD, THIS_BUILD],
      gate: true,
    })
    for (const ownership of ['sole', 'unknown'] as const) {
      expect(await inspect(checkOf(userData, owned(ownership)).deps)).toMatchObject({
        kind: 'history-only',
      })
    }
    await appendFile(databaseFile(userData), Buffer.alloc(16, 0))
    expect(await inspect(checkOf(userData).deps)).toMatchObject({
      kind: 'failed',
      reason: 'replaced-outside',
      where: 'gate',
    })
  })

  it('refuses before any ordinary open while a journal is there, unreadable or not', async () => {
    const userData = await aWorkspace({
      migrations: THIS_BUILD,
      checkpoints: [THIS_BUILD, THIS_BUILD],
      journalAt: 'moving',
    })
    const left = await treeOf(userData)
    expect(await inspect(checkOf(userData, owned('unknown')).deps)).toEqual(
      notTheOnlyApp('unknown'),
    )
    expect(await treeOf(userData)).toEqual(left)

    const journal = await readFile(journalFile(userData), 'utf8')
    await writeFile(journalFile(userData), journal.slice(0, journal.length / 2))
    const before = await treeOf(userData)
    for (const ownership of ['sole', 'unknown'] as const) {
      expect(await inspect(checkOf(userData, owned(ownership)).deps)).toMatchObject({
        kind: 'failed',
        reason: 'recovery-unreadable',
        canRetry: false,
      })
    }
    expect(await treeOf(userData)).toEqual(before)
  })

  it('settles a journal found under the sole app, and does not open the data for work', async () => {
    const userData = await aWorkspace({
      migrations: THIS_BUILD,
      checkpoints: [THIS_BUILD, THIS_BUILD],
      journalAt: 'moving',
    })
    expect(await inspect(checkOf(userData).deps)).toMatchObject({ kind: 'history-only' })
    const planned = await aWorkspace({
      migrations: THIS_BUILD,
      checkpoints: [THIS_BUILD, THIS_BUILD],
      journalAt: 'planned',
    })
    expect(await inspect(checkOf(planned).deps)).toMatchObject({
      kind: 'failed',
      reason: 'restore-failed',
      during: 'restore',
    })
  })
})

describe('an unfinished restore found at start', () => {
  it('is finished when its copy still passes its check, and the start is history-only', async () => {
    const userData = await aNewerWorkspace({ journalAt: 'moving' })
    const { deps, seen } = checkOf(userData)
    expect(await inspect(deps)).toMatchObject({ kind: 'history-only' })
    expect(seen.working).toEqual(['restore'])
    await expect(stat(journalFile(userData))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('what a start that did not open prints after the fail line', () => {
  it('says the verdict in one sentence, with the check’s own detail', () => {
    const newer: StartupVerdict = {
      kind: 'newer',
      workspace: '/w',
      newer: { inTheDatabase: ONE_NEWER, inTheBuild: THIS_BUILD, madeBy: null },
      offers: null,
    }
    expect(whyItDidNotStart(newer)).toBe(
      `A newer version of BroCrew has updated this workspace's data (/w) to database version ${String(ONE_NEWER)}, and this ` +
        `version of BroCrew reads up to version ${String(THIS_BUILD)}. No recovery copy this version of BroCrew can open is kept.`,
    )
    expect(
      whyItDidNotStart({
        kind: 'failed',
        reason: 'migration-failed',
        canRetry: true,
        detail: 'It broke.',
      }),
    ).toBe("BroCrew could not update this workspace's data to this version. It broke.")
  })
})

describe('a fault a launch asks for', () => {
  it('names a step, and may say after it and which error, or one file’s rename', () => {
    expect(faultsFromSwitch('installed')).toEqual({ at: 'installed' })
    expect(faultsFromSwitch('staged,after,EBUSY')).toEqual({
      at: 'staged',
      after: true,
      error: 'EBUSY',
    })
    expect(faultsFromSwitch('copy,ENOSPC')).toEqual({ at: 'copy', error: 'ENOSPC' })
    expect(faultsFromSwitch('move:brobot2.sqlite:aside,EACCES')).toEqual({
      at: { move: 'brobot2.sqlite', to: 'aside' },
      error: 'EACCES',
    })
  })

  it('is refused when it names nothing this build knows', () => {
    expect(faultsFromSwitch('')).toBeNull()
    expect(faultsFromSwitch('somewhere')).toBeNull()
    expect(faultsFromSwitch('installed,EIO')).toBeNull()
    expect(faultsFromSwitch('manifest,after')).toBeNull()
    expect(faultsFromSwitch('move:brobot2.sqlite:elsewhere')).toBeNull()
    expect(faultsFromSwitch('move:brobot2.sqlite:aside,after')).toBeNull()
  })
})

describe('a test keeping the recovery window on a hidden launch', () => {
  it('says its name is for tests', () => {
    expect(KEEP_RECOVERY_WINDOW_SWITCH).toBe('brobot-test-keep-recovery-window')
  })

  it.each([false, true])('keeps the requested hidden recovery window, packaged=%s', (packaged) => {
    const said: string[] = []
    expect(keepsTheRecoveryWindow(true, packaged, (line) => said.push(line))).toBe(true)
    expect(said).toEqual([
      'BroCrew keeps its recovery window on a hidden launch: --brobot-test-keep-recovery-window',
    ])
  })

  it('changes nothing and says nothing when it was not asked for', () => {
    const said: string[] = []
    expect(keepsTheRecoveryWindow(false, false, (line) => said.push(line))).toBe(false)
    expect(keepsTheRecoveryWindow(false, true, (line) => said.push(line))).toBe(false)
    expect(said).toEqual([])
  })
})

const LEGACY_BUILD = BUILD_LINEAGE.filter((createdAt) => createdAt <= 1794254514029).length

it.each([
  { migrations: THIS_BUILD, pending: false, hasFallback: false },
  { migrations: THIS_BUILD, pending: true, hasFallback: false },
  ...Array.from({ length: 12 }, () => ({ migrations: THIS_BUILD, pending: true, hasFallback: true })),
  { migrations: LEGACY_BUILD, pending: true, hasFallback: false },
  ...Array.from({ length: 40 }, () => ({ migrations: LEGACY_BUILD, pending: true, hasFallback: true })),
])(
  'captures $migrations migrations before writers; pending=$pending compatible fallback=$hasFallback',
  async ({ migrations, pending, hasFallback }) => {
    const migrationsFolder =
      migrations === THIS_BUILD ? undefined : await aBuildWithOneMoreMigration()
    if (migrationsFolder) {
      const file = join(migrationsFolder, 'meta', '_journal.json')
      const journal = JSON.parse(await readFile(file, 'utf8'))
      journal.entries = journal.entries.slice(0, migrations)
      await writeFile(file, JSON.stringify(journal))
    }
    const userData = await aWorkspace({
      migrations,
      migrationsFolder,
      checkpoints: hasFallback
        ? [
            {
              migrations,
              createdAt: new Date(0).toISOString(),
            },
          ]
        : [],
    })
    let hashes = 0
    let stage = 'first check'
    const trace: unknown[] = []
    const database = databaseFile(userData)
    const now = () => {
      const wall = Date.now()
      const fileTime = statSync(database).mtimeMs
      trace.push({ stage, operation: 'capture clock', wall, fileTime })
      if (process.env.BROCREW_CHECKPOINT_CLOCK_CONTROL === 'lag') return wall - 1000
      if (process.env.BROCREW_CHECKPOINT_CLOCK_CONTROL === 'file') return Math.floor(fileTime)
      return wall
    }
    const fs: RecoveryFs = {
      ...nodeFs,
      async stat(file) {
        const result = await nodeFs.stat(file)
        if (file.startsWith(database)) {
          trace.push({ stage, operation: 'stat', suffix: file.slice(database.length), mtimeMs: result.mtimeMs, size: result.size })
        }
        return result
      },
      async lstat(file) {
        try {
          return await nodeFs.lstat(file)
        } catch (error) {
          if (errorCode(error) !== 'ENOENT') trace.push({ stage, operation: 'lstat', code: errorCode(error) })
          throw error
        }
      },
      async open(file, ...args) {
        try {
          return await nodeFs.open(file, ...args)
        } catch (error) {
          trace.push({ stage, operation: 'open', code: errorCode(error) })
          throw error
        }
      },
    }
    const { deps } = checkOf(userData, {
      fs,
      now,
      buildMigrationsFolder: pending ? await aBuildWithOneMoreMigration() : MIGRATIONS_FOLDER,
      packaged: true,
      verifyCopy: async () => {
        throw new Error('no startup full integrity check')
      },
      hashCopy: async (file) => {
        hashes++
        return { kind: 'ok', sha256: await sha256Of(file) }
      },
    })
    let resumedId: string | undefined
    let resumedCreatedAt: string | undefined
    const legacyReleaseCapture = hasFallback && migrations === LEGACY_BUILD
    if (legacyReleaseCapture) {
      const old = (await listCheckpoints(userData))[0]!
      await writeFile(
        manifestFile(userData, old.manifest.id),
        JSON.stringify({ ...old.manifest, reason: 'before-migration' }),
      )
    }
    if (hasFallback) {
      const captured = await captureCheckpoint({
        userData,
        ownership: 'sole',
        appVersion: THIS_VERSION,
        build: null,
        reason: legacyReleaseCapture ? 'first-start-of-release' : 'before-migration',
        now,
        verifyCopy: checkTheCopyHere,
        hashCopy: deps.hashCopy,
      })
      resumedId = captured.manifest.id
      resumedCreatedAt = captured.manifest.createdAt
      expect(existsSync(join(backupsDir(userData), resumedId, 'unfinished'))).toBe(true)
    }
    const first = await inspect(deps)
    const firstExpected = pending && (!hasFallback || legacyReleaseCapture) ? 'made' : 'not-needed'
    if (first.kind !== 'open' || first.checkpoint !== firstExpected) {
      console.error('checkpoint first diagnostic', JSON.stringify({
        trace, resumedCreatedAt, first, firstExpected, resumedId,
      }))
    }
    expect(first).toEqual({ kind: 'open', checkpoint: firstExpected })
    expect(hashes).toBe(pending ? (legacyReleaseCapture ? 2 : 1) : 0)
    const copies = await listCheckpoints(userData)
    expect(copies).toHaveLength(pending ? 1 : 0)
    if (pending) {
      const copy = copies[0]!
      expect(
        resumedId === undefined ||
          (legacyReleaseCapture ? copy.manifest.id !== resumedId : copy.manifest.id === resumedId),
      ).toBe(true)
      expect(copy.manifest.reason).toBe('before-migration')
      expect(copy.manifest.database.migrations).toHaveLength(migrations)
      const beforeRead = statSync(database).mtimeMs
      const live = new Database(database, { readonly: true })
      const saved = openCheckpointForRead(join(copy.folder, 'database.sqlite'))
      try {
        expectCapturedConversations(saved, live, migrations === LEGACY_BUILD)
      } finally {
        saved.close()
        live.close()
      }
      trace.push({ operation: 'fixture row read', beforeRead, afterRead: statSync(database).mtimeMs })
      expect(existsSync(join(copy.folder, 'unfinished'))).toBe(false)
      expect(await isIntact(copy)).toBe(true)
      stage = 'retry'
      const retried = await inspect(deps)
      if (retried.kind !== 'open' || retried.checkpoint !== 'not-needed' || process.env.BROCREW_CHECKPOINT_CLOCK_CONTROL === undefined) {
        console.error(retried.kind !== 'open' || retried.checkpoint !== 'not-needed' ? 'checkpoint retry failure' : 'checkpoint retry sample', JSON.stringify({
          trace, createdAt: copy.manifest.createdAt, resumedId,
          copies: (await listCheckpoints(userData)).map(({ manifest }) => ({
            id: manifest.id, createdAt: manifest.createdAt,
          })),
        }))
      }
      expect(
        retried,
        'a failed migration can retry using the completed checkpoint',
      ).toEqual({
        kind: 'open',
        checkpoint: 'not-needed',
      })
    }
  },
)
