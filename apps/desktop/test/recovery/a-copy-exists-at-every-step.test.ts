import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  captureCheckpoint,
  isIntact,
  listOfferable,
  prune,
} from '../../src/main/recovery/checkpoint'
import { inspect } from '../../src/main/recovery/coordinator'
import { buildLineage } from '../../src/main/recovery/database-facts'
import { nodeFs, type RecoveryFs } from '../../src/main/recovery/files'
import {
  captureAfterCompaction,
  prepareCheckpointReplacement,
} from '../../src/main/recovery/replace-checkpoint'
import { checkTheCopyHere } from '../helpers/check-the-copy-here'
import {
  aBuildWithOneMoreMigration,
  aRoot,
  installCoordinatorFixture,
} from '../helpers/coordinator-fixture'
import { fullCopyFs } from './lib/recovery-files'
import {
  MIGRATIONS_FOLDER,
  THIS_BUILD,
  THIS_VERSION,
  checkOf,
  makeRecoveryFixture,
} from './lib/recovery-fixture'

/** There is never a moment without a complete recovery copy, whichever step stops. */

installCoordinatorFixture()

const LINEAGE = await buildLineage(MIGRATIONS_FOLDER)

const NOW = Date.UTC(2026, 9, 16, 12)
const daysAgo = (days: number) => ({
  migrations: THIS_BUILD,
  createdAt: new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString(),
})

const aWorkspaceWithCopies = async () => {
  const userData = join(await aRoot(), 'data')
  await makeRecoveryFixture(userData, {
    migrations: THIS_BUILD,
    // The newer one is the kind routine pruning prefers over any other.
    checkpoints: [daysAgo(9), { ...daysAgo(2), reason: 'before-migration' }],
    now: NOW,
  })
  return userData
}

const completeCopies = async (userData: string): Promise<number> => {
  let complete = 0
  for (const copy of await listOfferable(userData, LINEAGE)) {
    if (await isIntact(copy)) complete += 1
  }
  return complete
}

/** Counts the complete copies after everything that removes or renames, and at every other write. */
const watched = (userData: string, base: RecoveryFs = nodeFs) => {
  const seen: number[] = []
  const after = <A extends unknown[]>(work: (...args: A) => Promise<void>) => {
    return async (...args: A): Promise<void> => {
      await work(...args)
      seen.push(await completeCopies(userData))
    }
  }
  const fs: RecoveryFs = {
    ...base,
    rename: after(base.rename),
    rm: after(base.rm),
    rmdir: after(base.rmdir),
    unlink: after(base.unlink),
    writeFile: after(base.writeFile),
  }
  return { fs, fewest: () => Math.min(...seen), steps: () => seen.length }
}

const STOPS = ['copy', 'verify', 'files', 'manifest', 'nowhere'] as const

describe('a complete recovery copy exists at every step', () => {
  it.each(STOPS)('at a start before a migration, stopped at %s', async (stoppedAt) => {
    const userData = await aWorkspaceWithCopies()
    const watch = watched(userData, fullCopyFs)
    const { deps } = checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      now: () => NOW,
      fs: watch.fs,
      beforeCheckpointStep: (step) => {
        if (step === stoppedAt) throw new Error('stopped by the test')
      },
    })

    await inspect(deps)

    expect(watch.steps()).toBeGreaterThan(0)
    expect(watch.fewest()).toBeGreaterThan(0)
    // As before: one copy once the new one is made, and both old ones when it could not be.
    expect(await completeCopies(userData)).toBe(stoppedAt === 'nowhere' ? 1 : 2)
  })

  it.each(STOPS)('when the workspace is made smaller, stopped at %s', async (stoppedAt) => {
    const userData = await aWorkspaceWithCopies()
    const watch = watched(userData, fullCopyFs)
    const options = {
      userData,
      ownership: 'sole' as const,
      appVersion: THIS_VERSION,
      fs: watch.fs,
    }
    await prepareCheckpointReplacement(options, LINEAGE, 1)
    const made = captureAfterCompaction(
      {
        ...options,
        build: null,
        verifyCopy: checkTheCopyHere,
        log: () => undefined,
        beforeStep: (step) => {
          if (step === stoppedAt) throw new Error('stopped by the test')
        },
      },
      LINEAGE,
    )

    if (stoppedAt === 'nowhere') await made
    else await expect(made).rejects.toThrow()

    expect(watch.fewest()).toBeGreaterThan(0)
    expect(await completeCopies(userData)).toBe(stoppedAt === 'nowhere' ? 1 : 2)
  })

  const NO_ROOM = {
    kind: 'failed',
    reason: 'checkpoint-failed',
    canRetry: true,
    summary: 'Not enough free disk space. Free some space, then open BroCrew again.',
  }

  /** A start before a migration whose disk fills when the new copy reaches `filledAt`. */
  const diskFull = () => Object.assign(new Error('the disk is full'), { code: 'ENOSPC' })
  const aStartThatFillsTheDisk = async (filledAt: string, error: () => Error = diskFull) => {
    const userData = await aWorkspaceWithCopies()
    const old = (await listOfferable(userData, LINEAGE)).map(({ folder }) => folder)
    const disk = { full: true }
    const { deps } = checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      now: () => NOW,
      fs: fullCopyFs,
      beforeCheckpointStep: (step) => {
        if (disk.full && step === filledAt) throw error()
      },
    })
    return {
      userData,
      deps,
      disk,
      oldKept: () => old.filter((folder) => existsSync(folder)).length,
    }
  }

  it.each(['copy', 'files', 'manifest'] as const)(
    'at a start whose new copy fills the disk at %s, which stops and deletes nothing',
    async (filledAt) => {
      const { userData, deps, disk, oldKept } = await aStartThatFillsTheDisk(filledAt)

      // Again on the next start, where a copy left waiting has no room to be completed either.
      for (const start of ['first', 'next']) {
        expect(await inspect(deps), start).toMatchObject(NO_ROOM)
        expect(oldKept(), start).toBe(2)
        expect(await completeCopies(userData), start).toBe(2)
      }

      disk.full = false
      expect(await inspect(deps)).toMatchObject({ kind: 'open' })
      expect(await completeCopies(userData)).toBe(1)
    },
  )

  it('at a start whose copy fails to close as well as filling the disk, which says the same', async () => {
    const { deps, oldKept } = await aStartThatFillsTheDisk(
      'copy',
      () => new AggregateError([diskFull()], 'Recovery stream close failed.'),
    )

    expect(await inspect(deps)).toMatchObject(NO_ROOM)
    expect(oldKept()).toBe(2)
  })

  it('at a start with too little room even counting the old copies, which says the same', async () => {
    const userData = await aWorkspaceWithCopies()
    const { deps } = checkOf(userData, {
      buildMigrationsFolder: await aBuildWithOneMoreMigration(),
      verifyCopy: checkTheCopyHere,
      now: () => NOW,
      fs: fullCopyFs,
      freeBytes: () => 0,
    })

    expect(await inspect(deps)).toMatchObject({
      ...NO_ROOM,
      summary: expect.stringMatching(
        /^Not enough free disk space: about \d[\d.]* [MG]B needed, 0 MB free\. Free some space, then open BroCrew again\.$/,
      ),
    })
    expect(await completeCopies(userData)).toBe(2)
  })

  it('when there is no room for a second copy beside the first, which both stay', async () => {
    const userData = await aWorkspaceWithCopies()
    await expect(
      prepareCheckpointReplacement(
        { userData, ownership: 'sole', appVersion: THIS_VERSION, freeBytes: () => 0 },
        LINEAGE,
        1,
      ),
    ).rejects.toThrow(/Existing recovery files were kept/)
    expect(await completeCopies(userData)).toBe(2)
  })

  it('and the compacted copy is the one kept when the removal was cut short', async () => {
    const userData = await aWorkspaceWithCopies()
    const captured = await captureCheckpoint({
      userData,
      ownership: 'sole',
      appVersion: THIS_VERSION,
      build: null,
      reason: 'after-compaction',
      verifyCopy: checkTheCopyHere,
      log: () => undefined,
    })
    const made = await captured.finish()

    await prune(userData, LINEAGE, { ownership: 'sole', currentAppVersion: THIS_VERSION })

    const left = await listOfferable(userData, LINEAGE)
    expect(left.map(({ manifest }) => manifest.id)).toEqual([made.manifest.id])
  })

  it('while old copies are let go of', async () => {
    const userData = await aWorkspaceWithCopies()
    const watch = watched(userData)

    await prune(userData, LINEAGE, {
      ownership: 'sole',
      currentAppVersion: THIS_VERSION,
      fs: watch.fs,
    })

    expect(watch.steps()).toBeGreaterThan(0)
    expect(watch.fewest()).toBeGreaterThan(0)
    expect(await completeCopies(userData)).toBe(1)
  })
})
