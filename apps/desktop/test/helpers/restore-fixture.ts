import { UNFLUSHED, withFileChanges } from '../recovery/lib/recovery-files'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, expect } from 'vitest'
import { openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import {
  parseGate,
  parseJournal,
  serializeManifest,
  STEPS,
  type CheckpointManifest,
  type HistoryOnlyGate,
  type ManifestFile,
  type Migration,
  type RestoreJournal,
  type Step,
} from '../../src/main/recovery/contract'
import { migrationsOf } from '../../src/main/recovery/database-facts'
import { type Moved, type RecoveryFs, type StepHooks } from '../../src/main/recovery/files'
import { RestoreStopped, type RestoreOptions } from '../../src/main/recovery/restore'

/**
 * The one fixture the restore test files stand on, split from recovery/restore.test.ts (1,909 lines):
 * the data folders, checkpoints, journals and faults they build, and the hooks each file installs.
 */
const here = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS = join(here, '../../src/main/db/migrations')
export const POSIX = process.platform !== 'win32'

const CHECKPOINT = '3f0c2b9e-5d1a-4c47-9a0e-6b1d2c3e4f50'
export const RESTORE = '9a8b7c6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d'
const WORKSPACE = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f'
export const ANOTHER = '0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e'
const CREATED_AT = '2026-10-01T09:00:00.000Z'

export const COPY_AT = `backups/${CHECKPOINT}/database.sqlite`
export const OLDER_DRAFTS_AT = `backups/${CHECKPOINT}/drafts.json`
export const MANIFEST_AT = `backups/${CHECKPOINT}/manifest.json`
export const GATE = 'recovery/history-only.json'
export const JOURNAL = 'recovery/restore-journal.json'
export const STAGED = `recovery/staged/${RESTORE}`
export const PRESERVED = `recovery/preserved/${RESTORE}`
export const RESTORED_ASIDE = `recovery/preserved/${RESTORE}-restored`

/** `size` bytes of `label`, repeated: a file whose content is its own. */
export function filled(label: string, size: number): Buffer {
  const text = Buffer.from(`${label}\n`)
  return Buffer.from(Array.from({ length: size }, (_, i) => text[i % text.length] ?? 0))
}

// The engine never opens the live family, so its files need only bytes of their own. The
// database is larger than any head a cheap fingerprint would read.
export const NEWER_DATABASE = filled('the newer database', 200_000)
export const NEWER_SIDECAR: Readonly<Record<Sidecar, Buffer>> = {
  '-wal': filled('its -wal', 8_272),
  '-shm': filled('its -shm', 32_768),
  '-journal': filled('its -journal', 4_608),
}
export const NEWER_DRAFTS = '{"version":1,"drafts":{"newer":"words not sent yet"}}\n'
export const OLDER_DRAFTS = '{"version":1,"drafts":{"older":"words from before"}}\n'
const SIGN_INS_NOW = '{"version":1,"changed":{"claude":1790000000000}}\n'
const SIGN_INS_THEN = '{"version":1,"changed":{"claude":1780000000000}}\n'

type Sidecar = '-wal' | '-shm' | '-journal'

/** The checkpoint's copy: a database migrated as the app migrates its own, in rollback mode. */
export let COPY: Buffer
/** This build's migrations as the copy records them, oldest first. */
export let BUILD: readonly Migration[]

/** This build's rule: the copy's migrations are this build's first ones, times and hashes alike. */
function canOpen(migrations: readonly Migration[]): boolean {
  return (
    migrations.length <= BUILD.length &&
    migrations.every(
      (one, index) => one.createdAt === BUILD[index]?.createdAt && one.hash === BUILD[index]?.hash,
    )
  )
}

export const roots: string[] = []

export function sha(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function coded(code: string): Error {
  return Object.assign(new Error(`${code}: made up by the test`), { code })
}

export interface Shape {
  /** The sidecars beside the live database. */
  readonly sidecars?: readonly Sidecar[]
  /** Whether the live data has a `drafts.json`. */
  readonly drafts?: boolean
  /** Whether the checkpoint holds a `drafts.json`. */
  readonly checkpointDrafts?: boolean
}

/** A data folder with a live database family that is newer than its one checkpoint. */
export function aDataFolder(shape: Shape = {}): string {
  const userData = mkdtempSync(join(tmpdir(), 'brobot2-restore-'))
  roots.push(userData)
  writeFileSync(join(userData, 'brobot2.sqlite'), NEWER_DATABASE)
  for (const suffix of shape.sidecars ?? ['-wal', '-shm']) {
    writeFileSync(join(userData, `brobot2.sqlite${suffix}`), NEWER_SIDECAR[suffix])
  }
  if (shape.drafts !== false) writeFileSync(join(userData, 'drafts.json'), NEWER_DRAFTS)
  writeFileSync(join(userData, 'sign-in-changes.json'), SIGN_INS_NOW)

  mkdirSync(join(userData, 'backups', CHECKPOINT), { recursive: true })
  writeFileSync(join(userData, 'backups', 'workspace-id'), `${WORKSPACE}\n`)
  writeFileSync(join(userData, COPY_AT), COPY)
  writeFileSync(join(userData, 'backups', CHECKPOINT, 'sign-in-changes.json'), SIGN_INS_THEN)
  if (shape.checkpointDrafts !== false) writeFileSync(join(userData, OLDER_DRAFTS_AT), OLDER_DRAFTS)
  writeTheManifest(userData, {
    files: [
      shape.checkpointDrafts === false
        ? { name: 'drafts.json', present: false }
        : {
            name: 'drafts.json',
            present: true,
            bytes: Buffer.byteLength(OLDER_DRAFTS),
            sha256: sha(OLDER_DRAFTS),
          },
      {
        name: 'sign-in-changes.json',
        present: true,
        bytes: Buffer.byteLength(SIGN_INS_THEN),
        sha256: sha(SIGN_INS_THEN),
      },
    ],
  })
  return userData
}

/**
 * Writes the checkpoint's manifest as its writer would, from the copy as it now is, with its files
 * and migrations given or kept.
 */
export function writeTheManifest(
  userData: string,
  changes: { readonly files?: readonly ManifestFile[]; readonly migrations?: readonly Migration[] },
): void {
  const path = join(userData, MANIFEST_AT)
  const old = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as CheckpointManifest)
    : undefined
  const copy = readFileSync(join(userData, COPY_AT))
  const manifest: CheckpointManifest = {
    format: 'brobot-checkpoint',
    version: 1,
    id: CHECKPOINT,
    createdAt: CREATED_AT,
    workspaceId: WORKSPACE,
    reason: 'before-migration',
    madeBy: { appVersion: '0.1.0', build: null },
    database: {
      file: 'database.sqlite',
      bytes: copy.length,
      sha256: sha(copy),
      migrations: changes.migrations ?? BUILD,
    },
    files: changes.files ?? old?.files ?? [],
  }
  writeFileSync(path, serializeManifest(manifest))
}

export function restoring(userData: string, more: Partial<RestoreOptions> = {}): RestoreOptions {
  return { userData, checkpointId: CHECKPOINT, canOpen, newId: () => RESTORE, ...more }
}

/**
 * Every file under `root`, by its `/`-separated path, with the sha256 of its bytes. A link is
 * listed as one, and not followed.
 */
export function filesIn(root: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      const name = relative(root, path).split(sep).join('/')
      if (entry.isSymbolicLink()) files[name] = 'a link'
      else if (entry.isDirectory()) walk(path)
      else files[name] = sha(readFileSync(path))
    }
  }
  walk(root)
  return files
}

interface Standing {
  readonly files: Record<string, string>
  readonly gate: unknown
}

/** The data folder's files apart from the gate, and the gate as read. */
export function standing(userData: string): Standing {
  const { [GATE]: gate, ...files } = filesIn(userData)
  if (gate === undefined) return { files, gate: null }
  const parsed = parseGate(readFileSync(join(userData, GATE), 'utf8'))
  return { files, gate: parsed.ok ? parsed.value : `unreadable: ${parsed.reason}` }
}

/** The live files of a data folder made with no shape given, by path, with their hashes. */
const AS_MADE: Readonly<Record<string, string>> = {
  'brobot2.sqlite': sha(NEWER_DATABASE),
  'brobot2.sqlite-wal': sha(NEWER_SIDECAR['-wal']),
  'brobot2.sqlite-shm': sha(NEWER_SIDECAR['-shm']),
  'drafts.json': sha(NEWER_DRAFTS),
}

/** The gate a restore of the checkpoint writes, over live files that were as `before` lists. */
export function theGate(
  checkpointDrafts = true,
  before: Record<string, string> = AS_MADE,
): HistoryOnlyGate {
  return {
    format: 'brobot-history-only',
    version: 1,
    restoreId: RESTORE,
    checkpointId: CHECKPOINT,
    checkpointCreatedAt: CREATED_AT,
    installed: [
      { live: 'brobot2.sqlite', present: true, sha256: sha(COPY) },
      { live: 'brobot2.sqlite-wal', present: false },
      { live: 'brobot2.sqlite-shm', present: false },
      { live: 'brobot2.sqlite-journal', present: false },
      { live: 'skills', present: false },
      { live: 'skills-off', present: false },
      { live: 'skills-conversion.json', present: false },
      checkpointDrafts
        ? { live: 'drafts.json', present: true, sha256: sha(OLDER_DRAFTS) }
        : { live: 'drafts.json', present: false },
      { live: 'archived.json', present: false },
      { live: 'assistant.json', present: false },
      { live: 'profile-execution.json', present: false },
    ],
    preserved: PRESERVED,
    preservedFiles: SET_ASIDE.map(([live]) => {
      const hash = before[live]
      return hash === undefined ? { live, present: false } : { live, present: true, sha256: hash }
    }),
  }
}

/** Each live name a restore sets aside, with its name in a recovery folder. */
const SET_ASIDE: readonly (readonly [string, string])[] = [
  ['brobot2.sqlite', 'database.sqlite'],
  ['brobot2.sqlite-wal', 'database.sqlite-wal'],
  ['brobot2.sqlite-shm', 'database.sqlite-shm'],
  ['brobot2.sqlite-journal', 'database.sqlite-journal'],
  ['skills', 'skills'],
  ['skills-off', 'skills-off'],
  ['skills-conversion.json', 'skills-conversion.json'],
  ['drafts.json', 'drafts.json'],
  ['archived.json', 'archived.json'],
  ['assistant.json', 'assistant.json'],
  ['profile-execution.json', 'profile-execution.json'],
]

function hashAt(files: Record<string, string>, path: string): string {
  const hash = files[path]
  if (hash === undefined) throw new Error(`${path} is not in the data folder`)
  return hash
}

export function asItWas(before: Record<string, string>): Standing {
  return { files: before, gate: null }
}

/** `before` after a finished restore: every participant checked by its bytes' hash. */
export function restoredFrom(before: Record<string, string>): Standing {
  const files = Object.fromEntries(
    Object.entries(before).filter(([path]) => !SET_ASIDE.some(([live]) => live === path)),
  )
  for (const [live, kept] of SET_ASIDE) {
    const hash = before[live]
    if (hash !== undefined) files[`${PRESERVED}/${kept}`] = hash
  }
  files['brobot2.sqlite'] = hashAt(before, COPY_AT)
  const drafts = before[OLDER_DRAFTS_AT]
  if (drafts !== undefined) files['drafts.json'] = drafts
  return { files, gate: theGate(drafts !== undefined, before) }
}

/** Where a test stops a restore or a return: before or after a step, or after one rename. */
export type Fault =
  | { readonly at: Step; readonly after?: boolean }
  | { readonly move: string; readonly to: Moved['to'] }

export function said(fault: Fault): string {
  return 'at' in fault
    ? `${fault.after === true ? 'after' : 'before'} ${fault.at}`
    : `after moving ${fault.move} to ${fault.to}`
}

/** Hooks that throw a coded error once, at `fault`, as a stop at that point would. */
export function stoppingAt(fault: Fault, code = 'EBUSY'): StepHooks {
  let fired = false
  const fire = (): never => {
    fired = true
    throw coded(code)
  }
  return {
    beforeStep: (step) => {
      if (!fired && 'at' in fault && fault.after !== true && step === fault.at) fire()
    },
    afterStep: (step) => {
      if (!fired && 'at' in fault && fault.after === true && step === fault.at) fire()
    },
    afterMove: (moved) => {
      if (!fired && 'move' in fault && moved.live === fault.move && moved.to === fault.to) fire()
    },
  }
}

/** Hooks that stop at `step` every time it is reached. */
export function alwaysStoppingBefore(step: Step, code = 'EBUSY'): StepHooks {
  return {
    beforeStep: (reached) => {
      if (reached === step) throw coded(code)
    },
  }
}

export async function stoppedBy(work: Promise<unknown>): Promise<RestoreStopped> {
  const error = await work.then(
    () => null,
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(RestoreStopped)
  return error as RestoreStopped
}

/** The step the journal on disk names, or null with none. */
export function journalStep(userData: string): string | null {
  const path = join(userData, JOURNAL)
  if (!existsSync(path)) return null
  const parsed = parseJournal(readFileSync(path, 'utf8'))
  return parsed.ok ? parsed.value.step : `unreadable: ${parsed.reason}`
}

export function theJournal(userData: string): RestoreJournal {
  const parsed = parseJournal(readFileSync(join(userData, JOURNAL), 'utf8'))
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.value
}

/**
 * A file system that dies at its `at`-th change: that change and every one after it fail, as if the
 * process had stopped there. Reads go on working.
 */
export function dyingAt(at: number): { readonly fs: RecoveryFs; readonly changes: () => number } {
  const real = UNFLUSHED
  let changes = 0
  const change = <T>(op: () => Promise<T>): Promise<T> => {
    changes += 1
    return changes >= at ? Promise.reject(coded('ECRASH')) : op()
  }
  const fs: RecoveryFs = {
    ...withFileChanges(real, change),
    rename: (from, to) => change(() => real.rename(from, to)),
  }
  return { fs, changes: () => changes }
}

/** A file system whose renames fail with `code` when `when` says so. */
export function renamesFailing(
  code: string,
  when: (from: string, to: string) => boolean,
): RecoveryFs {
  return {
    ...UNFLUSHED,
    rename: (from, to) =>
      when(from, to) ? Promise.reject(coded(code)) : UNFLUSHED.rename(from, to),
  }
}

/** Removes a data folder at once, for loops that make hundreds of them. */
export function throwAway(userData: string): void {
  rmSync(userData, { recursive: true, force: true })
  roots.splice(roots.indexOf(userData), 1)
}

export function flipAByte(path: string, at = 200): void {
  const bytes = readFileSync(path)
  bytes[at] = (bytes[at] ?? 0) ^ 0xff
  writeFileSync(path, bytes)
}

export function rewriteTheJournal(
  userData: string,
  change: (record: Record<string, unknown>) => void,
): void {
  const path = join(userData, JOURNAL)
  const record = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  change(record)
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`)
}

/** Whether this system lets the test make a symbolic link to a folder. */
function canLink(): boolean {
  const root = mkdtempSync(join(tmpdir(), 'brobot2-restore-link-'))
  try {
    mkdirSync(join(root, 'target'))
    symlinkSync(join(root, 'target'), join(root, 'link'), 'junction')
    return true
  } catch {
    return false
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export const LINKS = canLink()

/** Whether this system lets the test make a symbolic link to a file (Windows may need a right). */
function canLinkAFile(): boolean {
  const root = mkdtempSync(join(tmpdir(), 'brobot2-restore-link-'))
  try {
    writeFileSync(join(root, 'target'), 'x')
    symlinkSync(join(root, 'target'), join(root, 'link'))
    return true
  } catch {
    return false
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export const FILE_LINKS = canLinkAFile()

/** The shapes each boundary is stopped in: drafts each way, and each sidecar. */
export const SHAPES: readonly (readonly [string, Shape])[] = [
  ['drafts on both sides, a -wal and a -shm', {}],
  [
    'drafts only in the copy, and a -journal',
    { drafts: false, checkpointDrafts: true, sidecars: ['-journal'] },
  ],
  ['drafts only live, and no sidecar', { drafts: true, checkpointDrafts: false, sidecars: [] }],
  [
    'no drafts on either side, and all three sidecars',
    { drafts: false, checkpointDrafts: false, sidecars: ['-wal', '-shm', '-journal'] },
  ],
]

/** Every rename a clean run of `work` makes, in order. */
export async function movesIn(work: (hooks: StepHooks) => Promise<unknown>): Promise<Moved[]> {
  const moves: Moved[] = []
  await work({ afterMove: (moved) => moves.push(moved) })
  return moves
}

/** Every point a restore or return can be stopped at: each side of each step, and each rename. */
export function faultsWith(moves: readonly Moved[]): Fault[] {
  return [
    ...STEPS.flatMap((at) => [{ at }, { at, after: true }]),
    ...moves.map(({ live, to }) => ({ move: live, to })),
  ]
}

/** The step the journal names when a run is stopped at `fault`: the one before it. */
export function stepBefore(fault: Fault): Step | null {
  if (!('at' in fault)) return null
  const index = STEPS.indexOf(fault.at)
  return index === 0 ? null : (STEPS[index - 1] ?? null)
}

/** The hooks every split file needs, registered by its own call. */
export function installRestoreFixture(): void {
  beforeAll(async () => {
    const folder = mkdtempSync(join(tmpdir(), 'brobot2-restore-copy-'))
    try {
      const file = join(folder, 'database.sqlite')
      const db = openDatabase(file)
      applyMigrations(db, MIGRATIONS)
      db.pragma('journal_mode = DELETE')
      db.close()
      COPY = readFileSync(file)
      const recorded = await migrationsOf(file)
      if (recorded.kind !== 'recorded') throw new Error(`the copy's migrations: ${recorded.kind}`)
      BUILD = recorded.migrations
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })
}
