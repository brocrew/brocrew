import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  parseGate,
  parseJournal,
  parseManifest,
  parseWorkspaceId,
  serializeGate,
  serializeJournal,
  serializeManifest,
  STEPS,
  type CheckpointManifest,
  type HistoryOnlyGate,
  type Parsed,
  type Participant,
  type RestoreJournal,
} from '../../src/main/recovery/contract'
import { fromRecorded, isSafeName, isUuid, participantPlaces } from '../../src/main/recovery/layout'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const CHECKPOINT = '4f1c2a0e-6d4b-4a59-9d2e-1c0f3b6a7e81'
const RESTORE = '9b8e7d6c-5a4b-4c3d-8e2f-0a1b2c3d4e5f'
const WORKSPACE = '0c3a9f7e-2b1d-4e6f-a8c9-5d4e3f2a1b0c'

const manifest: CheckpointManifest = {
  format: 'brobot-checkpoint',
  version: 1,
  id: CHECKPOINT,
  createdAt: '2026-10-10T09:00:00.000Z',
  workspaceId: WORKSPACE,
  reason: 'first-start-of-release',
  madeBy: { appVersion: '0.1.0', build: null },
  database: {
    file: 'database.sqlite',
    bytes: 123_456,
    sha256: SHA_A,
    migrations: [
      { createdAt: 1_790_000_000_000, hash: SHA_B },
      { createdAt: 1_790_000_001_000, hash: SHA_C },
      { createdAt: 1_790_000_002_000, hash: SHA_A },
    ],
  },
  files: [
    { name: 'drafts.json', present: true, bytes: 12, sha256: SHA_B },
    { name: 'sign-in-changes.json', present: false },
  ],
}

function participant(
  live: string,
  role: Participant['role'],
  was: Participant['was'],
  becomes: Participant['becomes'],
  kind: 'restore' | 'return' = 'restore',
): Participant {
  return { live, role, ...participantPlaces(kind, RESTORE, live), was, becomes }
}

const journal: RestoreJournal = {
  format: 'brobot-restore',
  version: 1,
  id: RESTORE,
  kind: 'restore',
  checkpointId: CHECKPOINT,
  startedAt: '2026-10-11T08:00:00.000Z',
  step: 'staged',
  participants: [
    participant(
      'brobot2.sqlite',
      'database',
      { present: true, sha256: SHA_B },
      { present: true, sha256: SHA_A },
    ),
    participant(
      'brobot2.sqlite-wal',
      'sidecar',
      { present: true, sha256: SHA_C },
      { present: false },
    ),
    participant('brobot2.sqlite-shm', 'sidecar', { present: false }, { present: false }),
    participant('brobot2.sqlite-journal', 'sidecar', { present: false }, { present: false }),
    participant('drafts.json', 'state', { present: false }, { present: true, sha256: SHA_C }),
  ],
}

const gate: HistoryOnlyGate = {
  format: 'brobot-history-only',
  version: 1,
  restoreId: RESTORE,
  checkpointId: CHECKPOINT,
  checkpointCreatedAt: '2026-10-10T09:00:00.000Z',
  installed: [
    { live: 'brobot2.sqlite', present: true, sha256: SHA_A },
    { live: 'brobot2.sqlite-wal', present: false },
    { live: 'brobot2.sqlite-shm', present: false },
    { live: 'brobot2.sqlite-journal', present: false },
    { live: 'drafts.json', present: true, sha256: SHA_C },
  ],
  preserved: `recovery/preserved/${RESTORE}`,
  preservedFiles: [
    { live: 'brobot2.sqlite', present: true, sha256: SHA_B },
    { live: 'brobot2.sqlite-wal', present: true, sha256: SHA_C },
    { live: 'brobot2.sqlite-shm', present: false },
    { live: 'brobot2.sqlite-journal', present: false },
    { live: 'drafts.json', present: false },
  ],
}

const REMOVED = Symbol('removed')

/**
 * The record as JSON text with each change made: a `.`-separated path (array items by index) set
 * to a value, or taken out with {@link REMOVED}.
 */
function changed(record: object, ...changes: [path: string, value: unknown][]): string {
  const copy = JSON.parse(JSON.stringify(record)) as Record<string, unknown>
  for (const [path, value] of changes) {
    const keys = path.split('.')
    const last = keys.pop() ?? ''
    let at = copy
    for (const key of keys) at = at[key] as Record<string, unknown>
    if (value === REMOVED) delete at[last]
    else at[last] = value
  }
  return JSON.stringify(copy)
}

function reasonFor(parsed: Parsed<unknown>): string {
  expect(parsed.ok, 'the record was read').toBe(false)
  return parsed.ok ? '' : parsed.reason
}

interface Kind {
  readonly what: string
  readonly record: object
  readonly parse: (text: string) => Parsed<unknown>
  readonly format: string
  /** An object inside the record, to plant an unknown field in. */
  readonly inner: string
}

const KINDS: readonly Kind[] = [
  {
    what: 'manifest',
    record: manifest,
    parse: parseManifest,
    format: 'brobot-checkpoint',
    inner: 'database',
  },
  {
    what: 'journal',
    record: journal,
    parse: parseJournal,
    format: 'brobot-restore',
    inner: 'participants.0.was',
  },
  {
    what: 'gate',
    record: gate,
    parse: parseGate,
    format: 'brobot-history-only',
    inner: 'installed.0',
  },
]

for (const { what, record, parse, format, inner } of KINDS) {
  describe(`the ${what}, read strictly`, () => {
    it('reads a well-formed record as it was written', () => {
      expect(parse(JSON.stringify(record))).toEqual({ ok: true, value: record })
    })

    it('refuses text that is not JSON, or JSON that is not an object', () => {
      expect(reasonFor(parse('{"format":'))).toBe('it is not JSON')
      expect(reasonFor(parse('[]'))).toContain('not an object')
      expect(reasonFor(parse('null'))).toContain('not an object')
    })

    it('refuses an unknown format, including the other records’', () => {
      expect(reasonFor(parse(changed(record, ['format', 'brobot-something'])))).toContain(format)
      for (const other of KINDS.filter((one) => one.what !== what)) {
        expect(reasonFor(parse(JSON.stringify(other.record)))).toContain(format)
      }
    })

    it('refuses version 2, a version written as text, and no version', () => {
      expect(reasonFor(parse(changed(record, ['version', 2])))).toContain('version is 2')
      expect(reasonFor(parse(changed(record, ['version', '1'])))).toContain('version is "1"')
      expect(reasonFor(parse(changed(record, ['version', REMOVED])))).toBe('it has no version')
    })

    it('refuses a record missing any field it knows', () => {
      const known = Object.keys(record).filter((key) => key !== 'format' && key !== 'version')
      expect(known.length).toBeGreaterThan(4)
      for (const key of known) {
        expect(parse(changed(record, [key, REMOVED])).ok, key).toBe(false)
      }
    })

    it('reads a record holding fields it does not know, and keeps them on what it returns', () => {
      const text = changed(
        record,
        ['addedLater', { note: 'from a newer build' }],
        [`${inner}.addedLater`, true],
      )
      const parsed = parse(text)
      expect(parsed.ok).toBe(true)
      expect(parsed.ok && JSON.stringify(parsed.value)).toBe(text)
    })
  })
}

describe('the manifest', () => {
  it('refuses a missing or ill-typed field the code reads', () => {
    for (const [path, said] of [
      ['database.sha256', 'database.sha256'],
      ['database.migrations', 'database.migrations'],
      ['database.migrations.0.hash', 'migrations[0].hash'],
      ['madeBy.appVersion', 'madeBy.appVersion'],
      ['files.0.present', 'files[0].present'],
    ] as const) {
      expect(reasonFor(parseManifest(changed(manifest, [path, REMOVED]))), path).toContain(said)
    }
    expect(parseManifest(changed(manifest, ['database.bytes', '12'])).ok).toBe(false)
    expect(parseManifest(changed(manifest, ['reason', 'because'])).ok).toBe(false)
  })

  it('reads a state file recorded as absent without a size or hash, and a build named', () => {
    expect(parseManifest(changed(manifest, ['madeBy.build', 'abc1234'])).ok).toBe(true)
    expect(parseManifest(changed(manifest, ['files.0.present', false])).ok).toBe(true)
  })
})

describe('the journal', () => {
  it('reads every step, both kinds, and a return’s own places', () => {
    for (const step of STEPS) {
      expect(parseJournal(changed(journal, ['step', step])).ok, step).toBe(true)
    }
    const returning: RestoreJournal = {
      ...journal,
      kind: 'return',
      participants: journal.participants.map((one) => ({
        ...one,
        ...participantPlaces('return', RESTORE, one.live),
      })),
    }
    expect(parseJournal(JSON.stringify(returning))).toEqual({ ok: true, value: returning })
    expect(returning.participants[0]).toMatchObject({
      aside: `recovery/preserved/${RESTORE}-restored/database.sqlite`,
      incoming: `recovery/preserved/${RESTORE}/database.sqlite`,
    })
  })

  it('refuses an unknown step or kind', () => {
    expect(parseJournal(changed(journal, ['step', 'half-way'])).ok).toBe(false)
    expect(parseJournal(changed(journal, ['kind', 'undo'])).ok).toBe(false)
  })

  it('refuses a participant without its places or its file states', () => {
    for (const path of [
      'participants.0.aside',
      'participants.0.incoming',
      'participants.0.was',
      'participants.1.becomes',
    ]) {
      expect(parseJournal(changed(journal, [path, REMOVED])).ok, path).toBe(false)
    }
    expect(
      reasonFor(parseJournal(changed(journal, ['participants.1.was', { present: true }]))),
    ).toContain('was.sha256')
  })
})

describe('the gate', () => {
  it('reads what the restore set aside, sidecars with data included', () => {
    const parsed = parseGate(JSON.stringify(gate))
    expect(parsed.ok && parsed.value.preservedFiles).toEqual(gate.preservedFiles)
  })

  it('refuses lists that are not lists, and entries without their file state', () => {
    expect(parseGate(changed(gate, ['preservedFiles', 'all of them'])).ok).toBe(false)
    expect(parseGate(changed(gate, ['installed.0', { live: 'brobot2.sqlite' }])).ok).toBe(false)
    expect(parseGate(changed(gate, ['preserved', REMOVED])).ok).toBe(false)
  })

  it('refuses lists that leave out the database, or hold it as absent', () => {
    for (const key of ['installed', 'preservedFiles'] as const) {
      const list = gate[key]
      expect(reasonFor(parseGate(changed(gate, [key, list.slice(1)])))).toContain(
        'leaves out brobot2.sqlite',
      )
      expect(
        parseGate(changed(gate, [`${key}.0`, { live: 'brobot2.sqlite', present: false }])).ok,
      ).toBe(false)
    }
  })
})

describe('writing a record', () => {
  it('writes text this build reads back as the same record', () => {
    expect(parseManifest(serializeManifest(manifest))).toEqual({ ok: true, value: manifest })
    expect(parseJournal(serializeJournal(journal))).toEqual({ ok: true, value: journal })
    expect(parseGate(serializeGate(gate))).toEqual({ ok: true, value: gate })
    expect(serializeGate(gate).endsWith('}\n')).toBe(true)
  })

  it('keeps fields it does not know when a record it read is written again', () => {
    const parsed = parseJournal(
      changed(journal, ['addedLater', 'kept'], ['participants.0.addedLater', 1]),
    )
    if (!parsed.ok) throw new Error(parsed.reason)
    const rewritten = JSON.parse(serializeJournal({ ...parsed.value, step: 'installed' })) as {
      step: string
      addedLater: string
      participants: { addedLater?: number }[]
    }
    expect(rewritten.step).toBe('installed')
    expect(rewritten.addedLater).toBe('kept')
    expect(rewritten.participants[0]?.addedLater).toBe(1)
  })
})

describe('the workspace id', () => {
  it('is the file’s one line, or nothing when the file holds something else', () => {
    expect(parseWorkspaceId(`${WORKSPACE}\n`)).toBe(WORKSPACE)
    expect(parseWorkspaceId('')).toBeNull()
    expect(parseWorkspaceId('../x')).toBeNull()
    expect(parseWorkspaceId('two words')).toBeNull()
    expect(parseWorkspaceId('another-one')).toBeNull()
  })
})

describe('names and ids', () => {
  it('takes as ids only the lowercase version-4 UUIDs the app makes', () => {
    expect(isUuid(RESTORE)).toBe(true)
    expect(isUuid(randomUUID())).toBe(true)
    expect(isUuid(RESTORE.toUpperCase())).toBe(false)
    expect(isUuid('9b8e7d6c-5a4b-1c3d-8e2f-0a1b2c3d4e5f')).toBe(false)
    expect(isUuid(`${RESTORE}-restored`)).toBe(false)
    expect(isUuid('before-upgrade')).toBe(false)
  })

  it('refuses Windows device names, with or without an extension, and a name ending in a dot', () => {
    for (const name of [
      'CON',
      'con',
      'PRN.txt',
      'aux.json',
      'NUL',
      'nul.tar.gz',
      'COM1',
      'com9.log',
      'LPT1',
      'lpt9.json',
      'drafts.',
      'drafts ',
      '../drafts.json',
      'a/b',
      'a\\b',
      '.hidden',
    ]) {
      expect(isSafeName(name), name).toBe(false)
    }
    for (const name of [
      'drafts.json',
      'console.json',
      'nullable',
      'COM10',
      'database.sqlite-wal',
    ]) {
      expect(isSafeName(name), name).toBe(true)
    }
  })

  it('reads a recorded place only inside recovery/', () => {
    const userData = join('/', 'data')
    expect(fromRecorded(userData, `recovery/staged/${RESTORE}/database.sqlite`)).toBe(
      join(userData, 'recovery', 'staged', RESTORE, 'database.sqlite'),
    )
    expect(() => fromRecorded(userData, 'backups/x/database.sqlite')).toThrow('inside recovery/')
    expect(() => fromRecorded(userData, 'recovery/../brobot2.sqlite')).toThrow()
  })
})
