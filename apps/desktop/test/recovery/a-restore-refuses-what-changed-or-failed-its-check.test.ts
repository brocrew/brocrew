import { UNFLUSHED } from './lib/recovery-files'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { serializeGate } from '../../src/main/recovery/contract'
import { nodeFs, type RecoveryFs } from '../../src/main/recovery/files'
import {
  readGateOnDisk,
  readJournalOnDisk,
  recoverInterrupted,
  restore,
  returnToNewer,
  sweepLeftovers,
} from '../../src/main/recovery/restore'
import {
  installRestoreFixture,
  ANOTHER,
  COPY,
  COPY_AT,
  FILE_LINKS,
  Fault,
  GATE,
  JOURNAL,
  LINKS,
  MANIFEST_AT,
  NEWER_DATABASE,
  PRESERVED,
  RESTORED_ASIDE,
  STAGED,
  Shape,
  aDataFolder,
  asItWas,
  coded,
  filesIn,
  filled,
  flipAByte,
  journalStep,
  restoredFrom,
  restoring,
  rewriteTheJournal,
  roots,
  said,
  standing,
  stoppedBy,
  stoppingAt,
  theGate,
} from '../helpers/restore-fixture'

/**
 * A restore refuses what changed outside BroCrew, what no longer passes its check, unreadable records and a
 * link where one of its own folders should be. Split from restore.test.ts; the describe names are unchanged.
 */

installRestoreFixture()

describe('replacements that no longer pass their check', () => {
  it.each(['gate-installed', 'moving'] as const)(
    'a staged copy changed after a restore stopped before %s has every file put back as it was',
    async (step) => {
      const userData = aDataFolder()
      const before = filesIn(userData)
      await stoppedBy(restore(restoring(userData, stoppingAt({ at: step }))))
      flipAByte(join(userData, STAGED, 'database.sqlite'))
      expect(await recoverInterrupted({ userData })).toMatchObject({
        kind: 'rolled-back',
        what: 'restore',
      })
      expect(standing(userData)).toEqual(asItWas(before))
    },
  )

  it('a staged drafts.json changed after the copy was installed has the copy taken back out too', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(
      restore(restoring(userData, stoppingAt({ move: 'brobot2.sqlite', to: 'live' }))),
    )
    writeFileSync(join(userData, STAGED, 'drafts.json'), '{"changed":true}\n')
    const recovered = await recoverInterrupted({ userData })
    expect(recovered).toMatchObject({ kind: 'rolled-back' })
    expect(recovered.kind === 'rolled-back' && recovered.detail).toContain('drafts.json')
    expect(standing(userData)).toEqual(asItWas(before))
  })

  it('a restore whose journal never named staged is put back, even with every staged file whole', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'staged', after: true }))))
    expect(journalStep(userData)).toBe('planned')
    expect(readFileSync(join(userData, STAGED, 'database.sqlite'))).toEqual(COPY)
    const recovered = await recoverInterrupted({ userData })
    expect(recovered).toMatchObject({ kind: 'rolled-back', what: 'restore' })
    expect(recovered.kind === 'rolled-back' && recovered.detail).toContain('had been checked')
    expect(standing(userData)).toEqual(asItWas(before))
  })

  it('a staged copy that is gone has every file put back as it was', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    rmSync(join(userData, 'recovery', 'staged'), { recursive: true })
    expect(await recoverInterrupted({ userData })).toMatchObject({ kind: 'rolled-back' })
    expect(standing(userData)).toEqual(asItWas(before))
  })

  it('a restore whose gate is still to be written takes its date from the manifest', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'gate-installed' }))))
    expect(existsSync(join(userData, GATE))).toBe(false)
    expect(await recoverInterrupted({ userData })).toEqual({ kind: 'finished', what: 'restore' })
    expect(standing(userData)).toEqual(restoredFrom(before))
  })

  it('and has every file put back when the manifest is gone too', async () => {
    const userData = aDataFolder()
    const before = Object.fromEntries(
      Object.entries(filesIn(userData)).filter(([path]) => path !== MANIFEST_AT),
    )
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'gate-installed' }))))
    rmSync(join(userData, MANIFEST_AT))
    expect(await recoverInterrupted({ userData })).toMatchObject({ kind: 'rolled-back' })
    expect(standing(userData)).toEqual(asItWas(before))
  })
})

describe('data changed outside BroCrew while a restore was unfinished', () => {
  /** A restore stopped at `fault`, then the change; recovery must report it and touch nothing. */
  async function reportedAndUntouched(
    fault: Fault,
    change: (userData: string) => void,
    shape: Shape = {},
  ): Promise<void> {
    const userData = aDataFolder(shape)
    await stoppedBy(restore(restoring(userData, stoppingAt(fault))))
    change(userData)
    const before = filesIn(userData)
    const recovered = await recoverInterrupted({ userData })
    expect(recovered, said(fault)).toMatchObject({ kind: 'replaced-outside', where: 'journal' })
    expect(filesIn(userData), said(fault)).toEqual(before)
  }

  it.each([
    { at: 'gate-installed' },
    { at: 'moving' },
    { at: 'installed' },
    { at: 'done' },
  ] as const)('a different brobot2.sqlite written in place, stopped $at', async (fault) => {
    await reportedAndUntouched(fault, (userData) =>
      writeFileSync(join(userData, 'brobot2.sqlite'), filled('a database from elsewhere', 20_480)),
    )
  })

  it('a -wal changed and nothing else, before anything moved', async () => {
    await reportedAndUntouched({ at: 'moving' }, (userData) =>
      writeFileSync(join(userData, 'brobot2.sqlite-wal'), filled('a -wal from elsewhere', 8_272)),
    )
  })

  it('a -wal changed and nothing else, after it was set aside', async () => {
    await reportedAndUntouched({ move: 'brobot2.sqlite-wal', to: 'aside' }, (userData) =>
      writeFileSync(
        join(userData, PRESERVED, 'database.sqlite-wal'),
        filled('a -wal from elsewhere', 8_272),
      ),
    )
  })

  it('a -wal that appeared where there was none', async () => {
    await reportedAndUntouched(
      { at: 'moving' },
      (userData) =>
        writeFileSync(join(userData, 'brobot2.sqlite-wal'), filled('a -wal from elsewhere', 4_152)),
      { sidecars: [] },
    )
  })

  it('a database with the same size, time and first bytes, and another last byte', async () => {
    await reportedAndUntouched({ at: 'moving' }, (userData) => {
      const live = join(userData, 'brobot2.sqlite')
      const { atime, mtime } = statSync(live)
      flipAByte(live, NEWER_DATABASE.length - 1)
      utimesSync(live, atime, mtime)
      expect(statSync(live).size).toBe(NEWER_DATABASE.length)
    })
  })

  it('the same tail change to the database already set aside', async () => {
    await reportedAndUntouched({ move: 'brobot2.sqlite', to: 'aside' }, (userData) => {
      const aside = join(userData, PRESERVED, 'database.sqlite')
      const { atime, mtime } = statSync(aside)
      flipAByte(aside, NEWER_DATABASE.length - 1)
      utimesSync(aside, atime, mtime)
    })
  })

  it('a drafts.json changed before it moved', async () => {
    await reportedAndUntouched({ at: 'moving' }, (userData) =>
      writeFileSync(join(userData, 'drafts.json'), '{"version":1,"drafts":{}}\n'),
    )
  })

  it('a -wal written beside the installed copy', async () => {
    await reportedAndUntouched({ at: 'done' }, (userData) =>
      writeFileSync(join(userData, 'brobot2.sqlite-wal'), filled('a -wal from elsewhere', 4_152)),
    )
  })

  it('a set-aside database that is gone, with no empty database made', async () => {
    await reportedAndUntouched({ at: 'installed' }, (userData) => {
      rmSync(join(userData, PRESERVED, 'database.sqlite'))
      rmSync(join(userData, 'brobot2.sqlite'))
    })
  })

  it('a gate of another restore', async () => {
    await reportedAndUntouched({ at: 'moving' }, (userData) =>
      writeFileSync(
        join(userData, GATE),
        serializeGate({
          ...theGate(),
          restoreId: ANOTHER,
          preserved: `recovery/preserved/${ANOTHER}`,
        }),
      ),
    )
  })

  it('a gate removed once files had moved', async () => {
    await reportedAndUntouched({ move: 'brobot2.sqlite', to: 'aside' }, (userData) =>
      rmSync(join(userData, GATE)),
    )
  })

  it('a gate whose set-aside files are not the ones the journal found', async () => {
    await reportedAndUntouched({ at: 'moving' }, (userData) => {
      const gate = theGate()
      writeFileSync(
        join(userData, GATE),
        serializeGate({
          ...gate,
          preservedFiles: gate.preservedFiles.map((entry) =>
            entry.live === 'brobot2.sqlite-wal' ? { live: entry.live, present: false } : entry,
          ),
        }),
      )
    })
  })

  it.each([
    ['not JSON', 'not a record'],
    ['of a later version', JSON.stringify({ format: 'brobot-restore', version: 2 })],
  ])('a journal that is %s is reported as unreadable, and nothing is touched', async (_, text) => {
    const userData = aDataFolder()
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'installed' }))))
    writeFileSync(join(userData, JOURNAL), text)
    const before = filesIn(userData)
    expect(await recoverInterrupted({ userData })).toMatchObject({ kind: 'unreadable' })
    expect(filesIn(userData)).toEqual(before)
  })

  it('a journal naming a place outside its folders is unreadable, and nothing is touched', async () => {
    const userData = aDataFolder()
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    rewriteTheJournal(userData, (journal) => {
      const [first] = journal.participants as Record<string, unknown>[]
      if (first !== undefined) first.aside = 'recovery/../../elsewhere/database.sqlite'
    })
    const before = filesIn(userData)
    expect(await recoverInterrupted({ userData })).toMatchObject({ kind: 'unreadable' })
    expect(filesIn(userData)).toEqual(before)
  })
})

describe('data changed outside BroCrew while a return was unfinished', () => {
  /** A restore, a return stopped at `fault`, then the change; recovery must report it and touch nothing. */
  async function reportedAndUntouched(
    fault: Fault,
    change: (userData: string) => void,
  ): Promise<void> {
    const userData = aDataFolder()
    await restore(restoring(userData))
    await stoppedBy(returnToNewer({ userData, ...stoppingAt(fault) }))
    change(userData)
    const before = filesIn(userData)
    const recovered = await recoverInterrupted({ userData })
    expect(recovered, said(fault)).toMatchObject({ kind: 'replaced-outside', where: 'journal' })
    expect(filesIn(userData), said(fault)).toEqual(before)
  }

  it('a -wal changed and nothing else, after the return put it back in place', async () => {
    await reportedAndUntouched({ move: 'brobot2.sqlite-wal', to: 'live' }, (userData) =>
      writeFileSync(join(userData, 'brobot2.sqlite-wal'), filled('a -wal from elsewhere', 8_272)),
    )
  })

  it('the restored copy set aside, with the same size, time and first bytes, and another last byte', async () => {
    await reportedAndUntouched({ move: 'brobot2.sqlite', to: 'aside' }, (userData) => {
      const aside = join(userData, RESTORED_ASIDE, 'database.sqlite')
      const { atime, mtime } = statSync(aside)
      flipAByte(aside, COPY.length - 1)
      utimesSync(aside, atime, mtime)
      expect(statSync(aside).size).toBe(COPY.length)
    })
  })

  it('the newer database put back, changed in its last byte', async () => {
    await reportedAndUntouched({ move: 'brobot2.sqlite', to: 'live' }, (userData) => {
      const live = join(userData, 'brobot2.sqlite')
      const { atime, mtime } = statSync(live)
      flipAByte(live, NEWER_DATABASE.length - 1)
      utimesSync(live, atime, mtime)
    })
  })
})

describe('reading the records', () => {
  it('tries a journal held briefly by another program again, and settles it', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    let refusals = 3
    const held: RecoveryFs = {
      ...UNFLUSHED,
      readFile: (path) =>
        path.endsWith('restore-journal.json') && refusals-- > 0
          ? Promise.reject(coded('EBUSY'))
          : UNFLUSHED.readFile(path),
    }
    expect(await recoverInterrupted({ userData, fs: held })).toEqual({
      kind: 'finished',
      what: 'restore',
    })
    expect(standing(userData)).toEqual(restoredFrom(before))
  })

  it('throws a journal that cannot be read as one that may be tried again, and touches nothing', async () => {
    const userData = aDataFolder()
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    const before = filesIn(userData)
    const broken: RecoveryFs = {
      ...UNFLUSHED,
      readFile: (path) =>
        path.endsWith('restore-journal.json')
          ? Promise.reject(coded('EIO'))
          : UNFLUSHED.readFile(path),
    }
    const stopped = await stoppedBy(recoverInterrupted({ userData, fs: broken }))
    expect(stopped).toMatchObject({ journalLeft: true, canRetry: true })
    expect(filesIn(userData)).toEqual(before)
    expect(await readJournalOnDisk(userData, broken)).toMatchObject({
      kind: 'unreadable',
      canRetry: true,
    })
  })

  it('reads each record as absent, present, or unreadable with whether to try again', async () => {
    const userData = aDataFolder()
    expect(await readJournalOnDisk(userData)).toEqual({ kind: 'absent' })
    expect(await readGateOnDisk(userData)).toEqual({ kind: 'absent' })
    await restore(restoring(userData))
    expect(await readGateOnDisk(userData)).toEqual({ kind: 'present', value: theGate() })
    writeFileSync(join(userData, GATE), '{"format":"brobot-history-only","version":2}')
    expect(await readGateOnDisk(userData)).toMatchObject({ kind: 'unreadable', canRetry: false })
  })
})

describe.skipIf(!LINKS)('a link where one of BroBot’s own folders should be', () => {
  /** Makes `owned` (a `/`-separated path in the data folder) a link to a folder of its own. */
  function linked(userData: string, owned: string): string {
    const elsewhere = mkdtempSync(join(tmpdir(), 'brobot2-restore-elsewhere-'))
    roots.push(elsewhere)
    const parts = owned.split('/')
    mkdirSync(join(userData, ...parts.slice(0, -1)), { recursive: true })
    symlinkSync(elsewhere, join(userData, ...parts), 'junction')
    return elsewhere
  }

  /** Moves the folder `owned` to another place and links it back. Returns that place. */
  async function movedAndLinked(userData: string, owned: string): Promise<string> {
    const folder = join(userData, ...owned.split('/'))
    const elsewhere = join(mkdtempSync(join(tmpdir(), 'brobot2-restore-elsewhere-')), 'moved')
    roots.push(dirname(elsewhere))
    await nodeFs.rename(folder, elsewhere)
    symlinkSync(elsewhere, folder, 'junction')
    return elsewhere
  }

  it('refuses a restore through a linked recovery/, touching nothing on either side', async () => {
    const userData = aDataFolder()
    const elsewhere = linked(userData, 'recovery')
    writeFileSync(join(elsewhere, 'theirs.txt'), 'not BroBot’s')
    const before = filesIn(userData)
    const stopped = await stoppedBy(restore(restoring(userData)))
    expect(stopped).toMatchObject({ journalLeft: false, canRetry: false })
    expect(stopped.message).toContain('is a link')
    expect(filesIn(userData)).toEqual(before)
    expect(readdirSync(elsewhere)).toEqual(['theirs.txt'])
  })

  it('refuses a restore from a linked backups/, touching nothing on either side', async () => {
    const userData = aDataFolder()
    // The real copies, moved to another folder and linked back, as a person moving them would.
    const elsewhere = await movedAndLinked(userData, 'backups')
    const before = filesIn(userData)
    const theirs = filesIn(elsewhere)
    const stopped = await stoppedBy(restore(restoring(userData)))
    expect(stopped.message).toContain('is a link')
    expect(filesIn(userData)).toEqual(before)
    expect(filesIn(elsewhere)).toEqual(theirs)
  })

  it('reports an unfinished restore through a linked recovery/ and touches nothing', async () => {
    const userData = aDataFolder()
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    const elsewhere = await movedAndLinked(userData, 'recovery')
    const before = filesIn(userData)
    const theirs = filesIn(elsewhere)
    const recovered = await recoverInterrupted({ userData })
    expect(recovered).toMatchObject({ kind: 'replaced-outside', where: 'journal' })
    expect(recovered.kind === 'replaced-outside' && recovered.detail).toContain('is a link')
    expect(filesIn(userData)).toEqual(before)
    expect(filesIn(elsewhere)).toEqual(theirs)
  })

  it.each([STAGED, PRESERVED])(
    'reports an unfinished restore whose own %s became a link, and touches nothing',
    async (owned) => {
      const userData = aDataFolder()
      await stoppedBy(
        restore(restoring(userData, stoppingAt({ move: 'brobot2.sqlite', to: 'aside' }))),
      )
      const elsewhere = await movedAndLinked(userData, owned)
      const before = filesIn(userData)
      const theirs = filesIn(elsewhere)
      const recovered = await recoverInterrupted({ userData })
      expect(recovered).toMatchObject({ kind: 'replaced-outside', where: 'journal' })
      expect(recovered.kind === 'replaced-outside' && recovered.detail).toContain('is a link')
      expect(filesIn(userData)).toEqual(before)
      expect(filesIn(elsewhere)).toEqual(theirs)
    },
  )

  it.skipIf(!FILE_LINKS)(
    'refuses a restore of a checkpoint whose copy is a link, touching nothing',
    async () => {
      const userData = aDataFolder()
      const elsewhere = mkdtempSync(join(tmpdir(), 'brobot2-restore-elsewhere-'))
      roots.push(elsewhere)
      const copy = join(userData, COPY_AT)
      writeFileSync(join(elsewhere, 'database.sqlite'), readFileSync(copy))
      rmSync(copy)
      symlinkSync(join(elsewhere, 'database.sqlite'), copy)
      const before = filesIn(userData)
      const stopped = await stoppedBy(restore(restoring(userData)))
      expect(stopped).toMatchObject({ journalLeft: false, canRetry: false })
      expect(stopped.message).toContain('is a link')
      expect(filesIn(userData)).toEqual(before)
    },
  )

  it.skipIf(!FILE_LINKS)(
    'refuses to restore over a database that is a link, touching nothing',
    async () => {
      const userData = aDataFolder()
      const elsewhere = mkdtempSync(join(tmpdir(), 'brobot2-restore-elsewhere-'))
      roots.push(elsewhere)
      const live = join(userData, 'brobot2.sqlite')
      writeFileSync(join(elsewhere, 'brobot2.sqlite'), readFileSync(live))
      rmSync(live)
      symlinkSync(join(elsewhere, 'brobot2.sqlite'), live)
      const before = filesIn(userData)
      const stopped = await stoppedBy(restore(restoring(userData)))
      expect(stopped).toMatchObject({ journalLeft: false, canRetry: false })
      expect(stopped.message).toContain('not a file')
      expect(filesIn(userData)).toEqual(before)
      expect(readFileSync(join(elsewhere, 'brobot2.sqlite'))).toEqual(NEWER_DATABASE)
    },
  )

  it.each(['recovery', 'recovery/staged', 'recovery/scratch'])(
    'sweeps nothing through a linked %s',
    async (owned) => {
      const userData = aDataFolder()
      const elsewhere = linked(userData, owned)
      mkdirSync(join(elsewhere, ANOTHER))
      writeFileSync(join(elsewhere, ANOTHER, 'theirs.txt'), 'not BroBot’s')
      await sweepLeftovers(userData)
      expect(await recoverInterrupted({ userData })).toEqual({ kind: 'nothing-to-do' })
      expect(readdirSync(join(elsewhere, ANOTHER))).toEqual(['theirs.txt'])
    },
  )

  it('refuses a return through a linked recovery/preserved, touching nothing', async () => {
    const userData = aDataFolder()
    await restore(restoring(userData))
    const elsewhere = await movedAndLinked(userData, 'recovery/preserved')
    const before = filesIn(userData)
    const theirs = filesIn(elsewhere)
    const stopped = await stoppedBy(returnToNewer({ userData }))
    expect(stopped).toMatchObject({ journalLeft: false, canRetry: false })
    expect(filesIn(userData)).toEqual(before)
    expect(filesIn(elsewhere)).toEqual(theirs)
  })
})
