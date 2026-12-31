import { UNFLUSHED } from './lib/recovery-files'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { serializeGate, STEPS } from '../../src/main/recovery/contract'
import { type RecoveryFs } from '../../src/main/recovery/files'
import {
  ChangedOutside,
  recoverInterrupted,
  restore,
  returnToNewer,
  sweepLeftovers,
  whatChangedSinceTheGate,
  type RestoreOptions,
} from '../../src/main/recovery/restore'
import {
  installRestoreFixture,
  ANOTHER,
  BUILD,
  COPY,
  COPY_AT,
  GATE,
  JOURNAL,
  NEWER_DATABASE,
  NEWER_DRAFTS,
  NEWER_SIDECAR,
  OLDER_DRAFTS,
  OLDER_DRAFTS_AT,
  PRESERVED,
  RESTORE,
  RESTORED_ASIDE,
  SHAPES,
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
  sha,
  standing,
  stoppedBy,
  stoppingAt,
  theGate,
  theJournal,
  writeTheManifest,
} from '../helpers/restore-fixture'

installRestoreFixture()

describe('restore', () => {
  it('installs the copy and its drafts behind the gate, and sets the newer family and drafts aside together', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    const restored = await restore(restoring(userData))
    expect(restored).toEqual({ gate: theGate(), database: join(userData, 'brobot2.sqlite') })
    expect(standing(userData)).toEqual(restoredFrom(before))
    expect(readdirSync(join(userData, 'recovery')).sort()).toEqual([
      'history-only.json',
      'preserved',
    ])
  })

  it('records every participant’s place and full hash before and after, in its plan', async () => {
    const userData = aDataFolder({ sidecars: ['-wal'] })
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'staged' }))))
    const journal = theJournal(userData)
    expect(journal).toMatchObject({ id: RESTORE, kind: 'restore', step: 'planned' })
    expect(journal.participants).toEqual([
      {
        live: 'brobot2.sqlite',
        role: 'database',
        aside: `${PRESERVED}/database.sqlite`,
        incoming: `${STAGED}/database.sqlite`,
        was: { present: true, sha256: sha(NEWER_DATABASE) },
        becomes: { present: true, sha256: sha(COPY) },
      },
      {
        live: 'brobot2.sqlite-wal',
        role: 'sidecar',
        aside: `${PRESERVED}/database.sqlite-wal`,
        incoming: `${STAGED}/database.sqlite-wal`,
        was: { present: true, sha256: sha(NEWER_SIDECAR['-wal']) },
        becomes: { present: false },
      },
      {
        live: 'brobot2.sqlite-shm',
        role: 'sidecar',
        aside: `${PRESERVED}/database.sqlite-shm`,
        incoming: `${STAGED}/database.sqlite-shm`,
        was: { present: false },
        becomes: { present: false },
      },
      {
        live: 'brobot2.sqlite-journal',
        role: 'sidecar',
        aside: `${PRESERVED}/database.sqlite-journal`,
        incoming: `${STAGED}/database.sqlite-journal`,
        was: { present: false },
        becomes: { present: false },
      },
      {
        live: 'skills',
        role: 'state',
        aside: `${PRESERVED}/skills`,
        incoming: `${STAGED}/skills`,
        was: { present: false },
        becomes: { present: false },
      },
      {
        live: 'skills-off',
        role: 'state',
        aside: `${PRESERVED}/skills-off`,
        incoming: `${STAGED}/skills-off`,
        was: { present: false },
        becomes: { present: false },
      },
      {
        live: 'skills-conversion.json',
        role: 'state',
        aside: `${PRESERVED}/skills-conversion.json`,
        incoming: `${STAGED}/skills-conversion.json`,
        was: { present: false },
        becomes: { present: false },
      },
      {
        live: 'drafts.json',
        role: 'state',
        aside: `${PRESERVED}/drafts.json`,
        incoming: `${STAGED}/drafts.json`,
        was: { present: true, sha256: sha(NEWER_DRAFTS) },
        becomes: { present: true, sha256: sha(OLDER_DRAFTS) },
      },
      {
        live: 'archived.json',
        role: 'state',
        aside: `${PRESERVED}/archived.json`,
        incoming: `${STAGED}/archived.json`,
        was: { present: false },
        becomes: { present: false },
      },
      {
        live: 'assistant.json',
        role: 'state',
        aside: `${PRESERVED}/assistant.json`,
        incoming: `${STAGED}/assistant.json`,
        was: { present: false },
        becomes: { present: false },
      },
      {
        live: 'profile-execution.json',
        role: 'state',
        aside: `${PRESERVED}/profile-execution.json`,
        incoming: `${STAGED}/profile-execution.json`,
        was: { present: false },
        becomes: { present: false },
      },
    ])
  })

  it('reports its progress from the start, once per step, up to its total', async () => {
    const userData = aDataFolder()
    const seen: [number, number][] = []
    await restore(restoring(userData, { progress: (done, total) => seen.push([done, total]) }))
    expect(seen).toEqual(STEPS.map((_, index) => [index, STEPS.length]).concat([[6, 6]]))
  })

  it('goes on when the window it reports to has gone', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await restore(
      restoring(userData, {
        progress: () => {
          throw new Error('the window was closed')
        },
      }),
    )
    expect(standing(userData)).toEqual(restoredFrom(before))
  })

  describe('refuses, and changes nothing, for', () => {
    const cases: readonly [
      string,
      (userData: string) => void,
      () => Partial<RestoreOptions>,
      RegExp,
    ][] = [
      [
        'a copy whose bytes no longer match its manifest',
        (userData) => flipAByte(join(userData, COPY_AT)),
        () => ({}),
        /did not pass its check/,
      ],
      [
        'a copy whose drafts no longer match its manifest',
        (userData) => writeFileSync(join(userData, OLDER_DRAFTS_AT), '{"version":1,"drafts":{}}\n'),
        () => ({}),
        /did not pass its check/,
      ],
      [
        'a copy whose drafts are gone',
        (userData) => rmSync(join(userData, OLDER_DRAFTS_AT)),
        () => ({}),
        /did not pass its check/,
      ],
      [
        'a copy whose migrations are not the ones its manifest lists',
        (userData) => writeTheManifest(userData, { migrations: BUILD.slice(0, -1) }),
        () => ({}),
        /did not pass its check/,
      ],
      [
        'a copy whose migration hashes are not the ones its manifest lists',
        (userData) =>
          writeTheManifest(userData, {
            migrations: BUILD.map((one, index) => (index === 2 ? { ...one, hash: sha('x') } : one)),
          }),
        () => ({ canOpen: () => true }),
        /did not pass its check/,
      ],
      [
        'a copy that is not a single rollback-mode file',
        (userData) => {
          const bytes = Buffer.from(COPY)
          bytes[18] = 2
          bytes[19] = 2
          writeFileSync(join(userData, COPY_AT), bytes)
          writeTheManifest(userData, {})
        },
        () => ({}),
        /did not pass its check/,
      ],
      [
        'a copy made for another workspace',
        (userData) => writeFileSync(join(userData, 'backups', 'workspace-id'), `${ANOTHER}\n`),
        () => ({}),
        /another workspace/,
      ],
      [
        'a workspace id that is not one BroBot made',
        (userData) => writeFileSync(join(userData, 'backups', 'workspace-id'), 'another-one\n'),
        () => ({}),
        /another workspace/,
      ],
      [
        'a copy past this build’s migrations',
        () => undefined,
        () => ({ canOpen: () => false }),
        /needs a newer BroCrew/,
      ],
      [
        'a copy that is not there',
        () => undefined,
        () => ({ checkpointId: ANOTHER }),
        /did not find/,
      ],
      [
        'a copy named by something other than an id BroBot made',
        () => undefined,
        () => ({ checkpointId: 'CON' }),
        /did not find/,
      ],
      [
        'a data folder with no database',
        (userData) => rmSync(join(userData, 'brobot2.sqlite')),
        () => ({}),
        /no database to set aside/,
      ],
      [
        'data that is already a restored copy',
        (userData) => {
          mkdirSync(join(userData, 'recovery'))
          writeFileSync(
            join(userData, GATE),
            serializeGate({
              ...theGate(),
              restoreId: ANOTHER,
              preserved: `recovery/preserved/${ANOTHER}`,
            }),
          )
        },
        () => ({}),
        /already a restored copy/,
      ],
      [
        'data with a restore still unfinished',
        (userData) => {
          mkdirSync(join(userData, 'recovery'))
          writeFileSync(join(userData, JOURNAL), 'whatever it holds')
        },
        () => ({}),
        /restore is unfinished/,
      ],
    ]

    it.each(cases)('%s', async (_, arrange, more, refusal) => {
      const userData = aDataFolder()
      arrange(userData)
      const before = filesIn(userData)
      const hadRecovery = existsSync(join(userData, 'recovery'))
      const stopped = await stoppedBy(restore(restoring(userData, more())))
      expect(stopped.message).toMatch(refusal)
      expect(stopped).toMatchObject({ during: 'restore', journalLeft: false, canRetry: false })
      expect(filesIn(userData)).toEqual(before)
      expect(existsSync(join(userData, 'recovery'))).toBe(hadRecovery)
    })
  })

  it('leaves its journal when the disk fills as it stages, and recovery puts nothing out of place', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    const full: RecoveryFs = { ...UNFLUSHED, copyFile: () => Promise.reject(coded('ENOSPC')) }
    const stopped = await stoppedBy(restore(restoring(userData, { fs: full })))
    expect(stopped).toMatchObject({ during: 'restore', journalLeft: true, canRetry: true })
    expect(stopped.message).toContain('ENOSPC')
    expect(journalStep(userData)).toBe('planned')
    expect(await recoverInterrupted({ userData })).toMatchObject({
      kind: 'rolled-back',
      what: 'restore',
    })
    expect(standing(userData)).toEqual(asItWas(before))
  })
})

describe('drafts.json and each sidecar, restored and returned', () => {
  it.each(SHAPES)('%s: restored, then returned, byte for byte', async (_, shape) => {
    const userData = aDataFolder(shape)
    const before = filesIn(userData)
    await restore(restoring(userData))
    expect(standing(userData)).toEqual(restoredFrom(before))
    expect(existsSync(join(userData, 'drafts.json'))).toBe(shape.checkpointDrafts !== false)
    for (const suffix of ['-wal', '-shm', '-journal']) {
      expect(existsSync(join(userData, `brobot2.sqlite${suffix}`))).toBe(false)
    }
    await returnToNewer({ userData })
    expect(standing(userData)).toEqual(asItWas(before))
    expect(existsSync(join(userData, PRESERVED))).toBe(false)
  })
})

describe('sweepLeftovers', () => {
  it('removes staged, scratch and completed-return leftovers and temporary records, and keeps the rest', async () => {
    const userData = aDataFolder()
    for (const folder of ['staged', 'scratch']) {
      mkdirSync(join(userData, 'recovery', folder, ANOTHER), { recursive: true })
      writeFileSync(join(userData, 'recovery', folder, ANOTHER, 'database.sqlite'), 'left over')
      mkdirSync(join(userData, 'recovery', folder, 'not-an-id'))
      writeFileSync(join(userData, 'recovery', folder, 'not-an-id', 'kept.txt'), 'kept')
    }
    for (const entry of [`${ANOTHER}-restored`, ANOTHER, 'not-an-id-restored']) {
      mkdirSync(join(userData, 'recovery', 'preserved', entry), { recursive: true })
      writeFileSync(join(userData, 'recovery', 'preserved', entry, 'database.sqlite'), 'kept')
    }
    writeFileSync(join(userData, 'recovery', 'restore-journal.json.0123456789ab.tmp'), 'half')
    writeFileSync(join(userData, 'recovery', 'notes.txt'), 'kept')
    await sweepLeftovers(userData)
    const left = Object.keys(filesIn(userData)).filter((path) => path.startsWith('recovery/'))
    expect(left.sort()).toEqual([
      'recovery/notes.txt',
      `recovery/preserved/${ANOTHER}/database.sqlite`,
      'recovery/preserved/not-an-id-restored/database.sqlite',
      'recovery/scratch/not-an-id/kept.txt',
      'recovery/staged/not-an-id/kept.txt',
    ])
  })

  it('does nothing while a journal is on disk', async () => {
    const userData = aDataFolder()
    await stoppedBy(restore(restoring(userData, stoppingAt({ at: 'moving' }))))
    const before = filesIn(userData)
    await sweepLeftovers(userData)
    expect(filesIn(userData)).toEqual(before)
  })
})

describe('whatChangedSinceTheGate', () => {
  it('is null for the files the restore left, and names a change to any of them', async () => {
    const userData = aDataFolder()
    const { gate } = await restore(restoring(userData))
    expect(await whatChangedSinceTheGate(userData, gate)).toBeNull()

    writeFileSync(join(userData, 'drafts.json'), '{"changed":true}\n')
    expect(await whatChangedSinceTheGate(userData, gate)).toContain('drafts.json')
    writeFileSync(join(userData, 'drafts.json'), OLDER_DRAFTS)

    writeFileSync(join(userData, 'brobot2.sqlite-shm'), 'index')
    expect(await whatChangedSinceTheGate(userData, gate)).toContain('brobot2.sqlite-shm')
    rmSync(join(userData, 'brobot2.sqlite-shm'))

    const live = join(userData, 'brobot2.sqlite')
    flipAByte(live, COPY.length - 1)
    expect(await whatChangedSinceTheGate(userData, gate)).toContain('no longer the restored copy')
  })
})

describe('returnToNewer', () => {
  it('puts the newer family and its drafts back byte for byte, removes the gate and redundant restored copy', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await restore(restoring(userData))
    const seen: number[] = []
    const returned = await returnToNewer({ userData, progress: (done) => seen.push(done) })
    expect(returned).toEqual({ database: join(userData, 'brobot2.sqlite') })
    expect(standing(userData)).toEqual(asItWas(before))
    expect(existsSync(join(userData, PRESERVED))).toBe(false)
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('refuses, changing nothing, when the restored copy was changed outside BroCrew', async () => {
    const userData = aDataFolder()
    await restore(restoring(userData))
    writeFileSync(join(userData, 'brobot2.sqlite'), filled('a database from elsewhere', 20_480))
    const before = filesIn(userData)
    const stopped = await stoppedBy(returnToNewer({ userData }))
    expect(stopped).toMatchObject({ during: 'return', journalLeft: false, canRetry: false })
    expect(stopped.message).toMatch(/changed outside BroCrew/)
    expect(filesIn(userData)).toEqual(before)
  })

  it('refuses, changing nothing, when the restored drafts were changed outside BroCrew', async () => {
    const userData = aDataFolder()
    await restore(restoring(userData))
    writeFileSync(join(userData, 'drafts.json'), '{"changed":true}\n')
    const before = filesIn(userData)
    const stopped = await stoppedBy(returnToNewer({ userData }))
    expect(stopped.message).toMatch(/changed outside BroCrew/)
    expect(filesIn(userData)).toEqual(before)
  })

  it('refuses when there is no restore to return from, or its record cannot be read', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    expect((await stoppedBy(returnToNewer({ userData }))).message).toMatch(/not a restored copy/)
    expect(filesIn(userData)).toEqual(before)
    mkdirSync(join(userData, 'recovery'))
    writeFileSync(join(userData, GATE), 'not a record')
    expect((await stoppedBy(returnToNewer({ userData }))).message).toMatch(/could not read/)
  })

  it('refuses when the newer database it would put back is gone', async () => {
    const userData = aDataFolder()
    await restore(restoring(userData))
    rmSync(join(userData, PRESERVED, 'database.sqlite'))
    const before = filesIn(userData)
    const stopped = await stoppedBy(returnToNewer({ userData }))
    expect(stopped.message).toMatch(/not where it was left/)
    expect(stopped.cause).toBeInstanceOf(ChangedOutside)
    expect(filesIn(userData)).toEqual(before)
  })

  describe('refuses, as changed outside BroCrew and changing nothing, when the set-aside data', () => {
    const cases: readonly [string, Shape, (userData: string) => void, string][] = [
      [
        'lost the -wal the restore set aside',
        {},
        (userData) => rmSync(join(userData, PRESERVED, 'database.sqlite-wal')),
        `${PRESERVED}/database.sqlite-wal is gone`,
      ],
      [
        'gained a -wal the restore did not set aside',
        { sidecars: [] },
        (userData) =>
          writeFileSync(
            join(userData, PRESERVED, 'database.sqlite-wal'),
            filled('a -wal from elsewhere', 4_152),
          ),
        `${PRESERVED}/database.sqlite-wal is there, and it set none aside there`,
      ],
      [
        'holds drafts with other bytes',
        {},
        (userData) => flipAByte(join(userData, PRESERVED, 'drafts.json'), 5),
        `${PRESERVED}/drafts.json is not the file it set aside`,
      ],
      [
        'holds a database with another last byte',
        {},
        (userData) =>
          flipAByte(join(userData, PRESERVED, 'database.sqlite'), NEWER_DATABASE.length - 1),
        `${PRESERVED}/database.sqlite is not the file it set aside`,
      ],
    ]

    it.each(cases)('%s', async (_, shape, change, said) => {
      const userData = aDataFolder(shape)
      const { gate } = await restore(restoring(userData))
      change(userData)
      const before = filesIn(userData)
      const stopped = await stoppedBy(returnToNewer({ userData }))
      expect(stopped).toMatchObject({ during: 'return', journalLeft: false, canRetry: false })
      expect(stopped.cause).toBeInstanceOf(ChangedOutside)
      expect((stopped.cause as ChangedOutside).checkpointCreatedAt).toBe(gate.checkpointCreatedAt)
      expect(stopped.message).toContain(said)
      expect(filesIn(userData)).toEqual(before)
    })
  })

  it('refuses, changing nothing, a gate that lists a set-aside file this build does not move', async () => {
    const userData = aDataFolder()
    const { gate } = await restore(restoring(userData))
    writeFileSync(
      join(userData, GATE),
      serializeGate({
        ...gate,
        preservedFiles: [...gate.preservedFiles, { live: 'notes.json', present: false }],
      }),
    )
    const before = filesIn(userData)
    const stopped = await stoppedBy(returnToNewer({ userData }))
    expect(stopped).toMatchObject({ journalLeft: false, canRetry: false })
    expect(stopped.message).toContain('Use the newer BroCrew to return to newer data.')
    expect(filesIn(userData)).toEqual(before)
  })

  it('returns from a gate that lists the database alone, taking the other files as it finds them', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    const { gate } = await restore(restoring(userData))
    writeFileSync(
      join(userData, GATE),
      serializeGate({ ...gate, installed: gate.installed.slice(0, 1) }),
    )
    await stoppedBy(returnToNewer({ userData, ...stoppingAt({ at: 'moving' }) }))
    expect(await recoverInterrupted({ userData })).toEqual({ kind: 'finished', what: 'return' })
    expect(standing(userData)).toEqual(asItWas(before))
  })

  it('refuses, changing nothing, a gate that lists a file this build does not move', async () => {
    const userData = aDataFolder()
    const { gate } = await restore(restoring(userData))
    writeFileSync(
      join(userData, GATE),
      serializeGate({
        ...gate,
        installed: [...gate.installed, { live: 'notes.json', present: false }],
      }),
    )
    const before = filesIn(userData)
    const stopped = await stoppedBy(returnToNewer({ userData }))
    expect(stopped).toMatchObject({ journalLeft: false, canRetry: false })
    expect(stopped.message).toMatch(/newer BroCrew/)
    expect(filesIn(userData)).toEqual(before)
  })

  it('refuses when the folder the restored copy goes to already holds files', async () => {
    const userData = aDataFolder()
    await restore(restoring(userData))
    mkdirSync(join(userData, RESTORED_ASIDE), { recursive: true })
    writeFileSync(join(userData, RESTORED_ASIDE, 'database.sqlite'), 'something')
    const before = filesIn(userData)
    expect((await stoppedBy(returnToNewer({ userData }))).message).toMatch(/already holds files/)
    expect(filesIn(userData)).toEqual(before)
  })

  it('a different brobot2.sqlite written while a return was unfinished is reported, and nothing is touched', async () => {
    const userData = aDataFolder()
    await restore(restoring(userData))
    await stoppedBy(
      returnToNewer({ userData, ...stoppingAt({ move: 'brobot2.sqlite', to: 'aside' }) }),
    )
    expect(existsSync(join(userData, 'brobot2.sqlite'))).toBe(false)
    writeFileSync(join(userData, 'brobot2.sqlite'), filled('a database from elsewhere', 20_480))
    const before = filesIn(userData)
    expect(await recoverInterrupted({ userData })).toMatchObject({
      kind: 'replaced-outside',
      where: 'journal',
    })
    expect(filesIn(userData)).toEqual(before)
  })

  it('a newer database changed while a return was unfinished has the restored copy put back', async () => {
    const userData = aDataFolder()
    const before = filesIn(userData)
    await restore(restoring(userData))
    await stoppedBy(returnToNewer({ userData, ...stoppingAt({ at: 'moving' }) }))
    flipAByte(join(userData, PRESERVED, 'database.sqlite'))
    const changed = filesIn(userData)
    expect(await recoverInterrupted({ userData })).toMatchObject({
      kind: 'rolled-back',
      what: 'return',
    })
    expect(filesIn(userData)).toEqual(
      Object.fromEntries(Object.entries(changed).filter(([path]) => path !== JOURNAL)),
    )
    expect(standing(userData).gate).toEqual(restoredFrom(before).gate)
  })
})
