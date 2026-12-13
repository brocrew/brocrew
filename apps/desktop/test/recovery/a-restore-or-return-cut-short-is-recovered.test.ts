import { UNFLUSHED } from './lib/recovery-files'
import { existsSync, rmSync } from 'node:fs'
import { join, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { type RecoveryFs } from '../../src/main/recovery/files'
import {
  CannotPutBack,
  recoverInterrupted,
  restore,
  RestoreStopped,
  returnToNewer,
} from '../../src/main/recovery/restore'
import {
  installRestoreFixture,
  GATE,
  JOURNAL,
  POSIX,
  PRESERVED,
  SHAPES,
  STAGED,
  aDataFolder,
  alwaysStoppingBefore,
  asItWas,
  coded,
  dyingAt,
  faultsWith,
  filesIn,
  journalStep,
  movesIn,
  renamesFailing,
  restoredFrom,
  restoring,
  rewriteTheJournal,
  said,
  standing,
  stepBefore,
  stoppedBy,
  stoppingAt,
  throwAway,
} from '../helpers/restore-fixture'

/**
 * A restore or a return cut short, at any boundary, by any one change to the disk, a failed flush or a
 * move that cannot succeed, is recovered. Split from restore.test.ts; the describe names are unchanged.
 */

installRestoreFixture()

describe('a restore stopped at any boundary, then recovered', () => {
  for (const [name, shape] of SHAPES) {
    it(`ends restored or as it was, and stays so (${name})`, async () => {
      const moves = await movesIn((hooks) => restore(restoring(aDataFolder(shape), hooks)))
      expect(moves.map(({ to }) => to)).toContain('aside')
      expect(moves.map(({ to }) => to)).toContain('live')
      for (const fault of faultsWith(moves)) {
        const userData = aDataFolder(shape)
        const before = filesIn(userData)
        const stopped = await stoppedBy(restore(restoring(userData, stoppingAt(fault))))
        expect(stopped.message, said(fault)).toContain('EBUSY')
        expect(stopped.canRetry, said(fault)).toBe(true)
        if ('at' in fault) expect(journalStep(userData), said(fault)).toBe(stepBefore(fault))

        const recovered = await recoverInterrupted({ userData, fs: UNFLUSHED })
        // Until the journal names `staged`, the copy was never confirmed checked.
        const notBegun = 'at' in fault && (fault.at === 'planned' || fault.at === 'staged')
        if (notBegun) {
          expect(recovered.kind, said(fault)).toBe(
            fault.at === 'planned' ? 'nothing-to-do' : 'rolled-back',
          )
          expect(standing(userData), said(fault)).toEqual(asItWas(before))
        } else {
          expect(recovered, said(fault)).toEqual({ kind: 'finished', what: 'restore' })
          expect(standing(userData), said(fault)).toEqual(restoredFrom(before))
        }
        const settled = filesIn(userData)
        expect(await recoverInterrupted({ userData })).toEqual({ kind: 'nothing-to-do' })
        expect(filesIn(userData), said(fault)).toEqual(settled)
        throwAway(userData)
      }
    })
  }

  it.each(['ENOSPC', 'EACCES'])('carries a %s from the step that failed', async (code) => {
    const userData = aDataFolder()
    const stopped = await stoppedBy(
      restore(restoring(userData, stoppingAt({ at: 'moving' }, code))),
    )
    expect(stopped).toMatchObject({ journalLeft: true, canRetry: true })
    expect(stopped.message).toContain(code)
  })

  it('stays unfinished while the same step keeps failing, and finishes once it does not', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    const failing = alwaysStoppingBefore('installed')
    await stoppedBy(restore(restoring(userData, failing)))
    const again = await stoppedBy(recoverInterrupted({ userData, ...failing }))
    expect(again).toMatchObject({ during: 'restore', journalLeft: true, canRetry: true })
    expect(existsSync(join(userData, JOURNAL))).toBe(true)
    expect(await recoverInterrupted({ userData })).toEqual({ kind: 'finished', what: 'restore' })
    expect(standing(userData)).toEqual(restoredFrom(before))
  })

  it('is finished from a journal that names done with its staged folder gone', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'done', after: true }))))
    expect(existsSync(join(userData, STAGED))).toBe(false)
    rewriteTheJournal(userData, (journal) => {
      journal.step = 'done'
    })
    expect(await recoverInterrupted({ userData })).toEqual({ kind: 'finished', what: 'restore' })
    expect(standing(userData)).toEqual(restoredFrom(before))
  })
})

describe('a return stopped at any boundary, then recovered', () => {
  for (const [name, shape] of SHAPES) {
    it(`ends returned or still restored, and stays so (${name})`, async () => {
      const moves = await movesIn(async (hooks) => {
        const userData = aDataFolder(shape)
        await restore(restoring(userData, { fs: UNFLUSHED }))
        await returnToNewer({ userData, ...hooks })
      })
      for (const fault of faultsWith(moves)) {
        const userData = aDataFolder(shape)
        const before = filesIn(userData)
        await restore(restoring(userData, { fs: UNFLUSHED }))
        const stopped = await stoppedBy(returnToNewer({ userData, ...stoppingAt(fault) }))
        expect(stopped.message, said(fault)).toContain('EBUSY')
        if ('at' in fault) expect(journalStep(userData), said(fault)).toBe(stepBefore(fault))

        const recovered = await recoverInterrupted({ userData, fs: UNFLUSHED })
        if ('at' in fault && fault.at === 'planned') {
          expect(recovered, said(fault)).toEqual({ kind: 'nothing-to-do' })
          expect(standing(userData), said(fault)).toEqual(restoredFrom(before))
        } else {
          expect(recovered, said(fault)).toEqual({ kind: 'finished', what: 'return' })
          expect(standing(userData), said(fault)).toEqual(asItWas(before))
        }
        expect(await recoverInterrupted({ userData })).toEqual({ kind: 'nothing-to-do' })
        throwAway(userData)
      }
    })
  }
})

describe('a restore that stops after any one change to the disk', () => {
  /** How many changes a whole restore makes. */
  async function changesInARestore(): Promise<number> {
    const counting = dyingAt(Number.POSITIVE_INFINITY)
    const userData = aDataFolder()
    await restore(restoring(userData, { fs: counting.fs }))
    throwAway(userData)
    return counting.changes()
  }

  /** Runs a restore that dies at change `at`; it stops, or finishes when only a clean-up failed. */
  async function aRestoreDyingAt(userData: string, at: number): Promise<void> {
    await restore(restoring(userData, { fs: dyingAt(at).fs })).catch((error: unknown) => {
      expect(error).toBeInstanceOf(RestoreStopped)
    })
  }

  it(
    'ends, after recoverInterrupted, restored behind its gate or exactly as it was',
    { timeout: 300_000 },
    async () => {
      const total = await changesInARestore()
      expect(total).toBeGreaterThan(20)
      const outcomes = new Set<string>()
      for (let at = 1; at <= total; at += 1) {
        const userData = aDataFolder()
        const before = filesIn(userData)
        await aRestoreDyingAt(userData, at)
        const journal = existsSync(join(userData, JOURNAL))
        const gate = existsSync(join(userData, GATE))
        const recovered = await recoverInterrupted({ userData, fs: UNFLUSHED })
        const end = standing(userData)
        const where = `stopped at change ${String(at)} of ${String(total)}`
        expect([restoredFrom(before), asItWas(before)], where).toContainEqual(end)
        if (gate) expect(end, where).toEqual(restoredFrom(before))
        if (!journal && !gate) expect(end, where).toEqual(asItWas(before))
        expect(existsSync(join(userData, JOURNAL)), where).toBe(false)
        const ended = isDeepStrictEqual(end, restoredFrom(before)) ? 'restored' : 'as it was'
        outcomes.add(`${recovered.kind}, ${ended}`)
        throwAway(userData)
      }
      expect([...outcomes]).toEqual(
        expect.arrayContaining([
          'finished, restored',
          'rolled-back, as it was',
          'nothing-to-do, as it was',
        ]),
      )
    },
  )

  it(
    'and when the recovery itself stops after any one change, the next recovery ends where an unbroken one would',
    { timeout: 600_000 },
    async () => {
      const total = await changesInARestore()
      let recoveries = 0
      for (let at = 1; at <= total; at += 1) {
        const reference = aDataFolder()
        await aRestoreDyingAt(reference, at)
        const leftAJournal = existsSync(join(reference, JOURNAL))
        await recoverInterrupted({ userData: reference, fs: UNFLUSHED })
        const expected = standing(reference)
        throwAway(reference)
        if (!leftAJournal) continue
        for (let dies = 1; ; dies += 1) {
          const userData = aDataFolder()
          await aRestoreDyingAt(userData, at)
          const recovery = dyingAt(dies)
          const finished = await recoverInterrupted({ userData, fs: recovery.fs }).then(
            () => true,
            (error: unknown) => {
              expect(error).toBeInstanceOf(RestoreStopped)
              return false
            },
          )
          await recoverInterrupted({ userData, fs: UNFLUSHED })
          const where = `restore stopped at change ${String(at)}, recovery at change ${String(dies)}`
          expect(standing(userData), where).toEqual(expected)
          throwAway(userData)
          recoveries += 1
          if (finished && recovery.changes() < dies) break
        }
      }
      expect(recoveries).toBeGreaterThan(total)
    },
  )
})

describe('a return that stops after any one change to the disk', () => {
  /** A data folder restored, and a return that dies at change `at`. */
  async function aReturnDyingAt(
    at: number,
  ): Promise<{ userData: string; before: Record<string, string> }> {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await restore(restoring(userData, { fs: UNFLUSHED }))
    await returnToNewer({ userData, fs: dyingAt(at).fs }).catch((error: unknown) => {
      expect(error).toBeInstanceOf(RestoreStopped)
    })
    return { userData, before }
  }

  async function changesInAReturn(): Promise<number> {
    const counting = dyingAt(Number.POSITIVE_INFINITY)
    const userData = aDataFolder()
    await restore(restoring(userData, { fs: UNFLUSHED }))
    await returnToNewer({ userData, fs: counting.fs })
    throwAway(userData)
    return counting.changes()
  }

  it(
    'ends returned, or still restored, after it stops at any one change',
    { timeout: 300_000 },
    async () => {
      const total = await changesInAReturn()
      expect(total).toBeGreaterThan(10)
      for (let at = 1; at <= total; at += 1) {
        const { userData, before } = await aReturnDyingAt(at)
        const underway = existsSync(join(userData, JOURNAL)) || !existsSync(join(userData, GATE))
        await recoverInterrupted({ userData, fs: UNFLUSHED })
        expect(standing(userData), `stopped at change ${String(at)} of ${String(total)}`).toEqual(
          underway ? asItWas(before) : restoredFrom(before),
        )
        throwAway(userData)
      }
    },
  )

  it(
    'and when the recovery itself stops after any one change, the next recovery ends returned',
    { timeout: 600_000 },
    async () => {
      const total = await changesInAReturn()
      let recoveries = 0
      for (let at = 1; at <= total; at += 1) {
        for (let dies = 1; ; dies += 1) {
          const { userData, before } = await aReturnDyingAt(at)
          if (!existsSync(join(userData, JOURNAL))) {
            throwAway(userData)
            break
          }
          const recovery = dyingAt(dies)
          const finished = await recoverInterrupted({ userData, fs: recovery.fs }).then(
            () => true,
            (error: unknown) => {
              expect(error).toBeInstanceOf(RestoreStopped)
              return false
            },
          )
          await recoverInterrupted({ userData, fs: UNFLUSHED })
          const where = `return stopped at change ${String(at)}, recovery at change ${String(dies)}`
          expect(standing(userData), where).toEqual(asItWas(before))
          throwAway(userData)
          recoveries += 1
          if (finished && recovery.changes() < dies) break
        }
      }
      expect(recoveries).toBeGreaterThan(total)
    },
  )
})

describe('a flush that fails after a record is renamed into place', () => {
  it('stops the restore with its journal left, and the next recovery settles it', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    // What puts the gate's rename on disk: its folder, or on Windows, which cannot flush a folder,
    // the gate itself flushed again under its name.
    const flushed = POSIX ? join(userData, 'recovery') : join(userData, GATE)
    let failed = false
    // The first such flush once the gate is renamed into place fails, as a disk error would.
    const flushFails: RecoveryFs = {
      ...UNFLUSHED,
      open: async (path, flags, mode) => {
        const handle = await UNFLUSHED.open(path, flags, mode)
        if (failed || path !== flushed || !existsSync(join(userData, GATE))) return handle
        failed = true
        return { ...handle, sync: () => Promise.reject(coded('EIO')) }
      },
    }
    const stopped = await stoppedBy(restore(restoring(userData, { fs: flushFails })))
    expect(failed).toBe(true)
    expect(stopped).toMatchObject({ during: 'restore', journalLeft: true, canRetry: true })
    expect(stopped.message).toContain('EIO')
    expect(journalStep(userData)).toBe('staged')
    expect(await recoverInterrupted({ userData })).toEqual({ kind: 'finished', what: 'restore' })
    expect(standing(userData)).toEqual(restoredFrom(before))
  })
})

describe('a move that cannot succeed by trying again', () => {
  const intoPlace = (from: string, to: string): boolean =>
    from.includes(`${sep}staged${sep}`) && to.endsWith(`${sep}brobot2.sqlite`)

  it('during a restore, has every file put back and says so', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    const stopped = await stoppedBy(
      restore(restoring(userData, { fs: renamesFailing('EXDEV', intoPlace) })),
    )
    expect(stopped).toMatchObject({ during: 'restore', journalLeft: false, canRetry: false })
    expect(stopped.message).toContain('EXDEV')
    expect(stopped.message).toContain('put the newer data back')
    expect(standing(userData)).toEqual(asItWas(before))
  })

  it('on the first file set aside, has nothing to put back', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(
      restore(
        restoring(userData, {
          fs: renamesFailing('EXDEV', (_, to) => to.includes(PRESERVED.split('/').join(sep))),
        }),
      ),
    )
    expect(standing(userData)).toEqual(asItWas(before))
  })

  it('when the folder it moves into is gone and the file is still there, is undone too', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    const stopped = await stoppedBy(
      restore(restoring(userData, { fs: renamesFailing('ENOENT', intoPlace) })),
    )
    expect(stopped.message).toContain('ENOENT')
    expect(standing(userData)).toEqual(asItWas(before))
  })

  it('found by recovery, is undone rather than tried at every start', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    const recovered = await recoverInterrupted({
      userData,
      fs: renamesFailing('EXDEV', intoPlace),
    })
    expect(recovered).toMatchObject({ kind: 'rolled-back', what: 'restore' })
    expect(standing(userData)).toEqual(asItWas(before))
    expect(await recoverInterrupted({ userData })).toEqual({ kind: 'nothing-to-do' })
  })

  it('during a return, leaves the restored copy in place behind its gate', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await restore(restoring(userData))
    const stopped = await stoppedBy(
      returnToNewer({
        userData,
        fs: renamesFailing(
          'EXDEV',
          (from, to) =>
            from.includes(`${PRESERVED.split('/').join(sep)}${sep}`) &&
            to.endsWith(`${sep}brobot2.sqlite`),
        ),
      }),
    )
    expect(stopped).toMatchObject({ during: 'return', journalLeft: false, canRetry: false })
    expect(standing(userData)).toEqual(restoredFrom(before))
  })

  it('that cannot be undone either, is said once with both causes, and the files wait for the next start', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    const intoLive = (_: string, to: string): boolean => to.endsWith(`${sep}brobot2.sqlite`)

    const stopped = await stoppedBy(
      restore(restoring(userData, { fs: renamesFailing('EXDEV', intoLive) })),
    )

    expect(stopped).toMatchObject({ during: 'restore', journalLeft: true, canRetry: false })
    expect(stopped.cause).toBeInstanceOf(CannotPutBack)
    expect(stopped.message).toContain('The restore stopped: BroCrew could not move brobot2.sqlite')
    expect(stopped.message).toContain('could not put brobot2.sqlite back where it was')
    expect(stopped.message).toContain('is on another disk than')
    expect(stopped.message).toContain('(EXDEV)')
    expect(journalStep(userData)).toBe('gate-installed')
    expect(existsSync(join(userData, 'brobot2.sqlite'))).toBe(false)

    expect(await recoverInterrupted({ userData })).toEqual({ kind: 'finished', what: 'restore' })
    expect(standing(userData)).toEqual(restoredFrom(before))
  })

  it('found by recovery and not undone either, says the same why at each try, until the cause is gone', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    const stuck = renamesFailing('EXDEV', (_, to) => to.endsWith(`${sep}brobot2.sqlite`))

    const first = await stoppedBy(recoverInterrupted({ userData, fs: stuck }))
    const second = await stoppedBy(recoverInterrupted({ userData, fs: stuck }))

    expect(first).toMatchObject({ journalLeft: true, canRetry: false })
    expect(first.cause).toBeInstanceOf(CannotPutBack)
    expect(first.message).toContain('tries again the next time it starts')
    expect(second.message).toBe(first.message)
    expect(await recoverInterrupted({ userData })).toEqual({ kind: 'finished', what: 'restore' })
    expect(standing(userData)).toEqual(restoredFrom(before))
  })

  it('a source that is gone is not taken for one: the journal stays and the change is reported', async () => {
    const userData = aDataFolder()
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    const vanishing: RecoveryFs = {
      ...UNFLUSHED,
      rename: async (from, to) => {
        if (from.endsWith(`${sep}brobot2.sqlite`)) {
          rmSync(from)
          throw coded('ENOENT')
        }
        await UNFLUSHED.rename(from, to)
      },
    }
    const stopped = await stoppedBy(recoverInterrupted({ userData, fs: vanishing }))
    expect(stopped).toMatchObject({ journalLeft: true })
    expect(await recoverInterrupted({ userData })).toMatchObject({ kind: 'replaced-outside' })
  })
})
