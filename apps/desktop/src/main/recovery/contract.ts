import type { HistoryOnlyGate } from '../../shared/recovery'
import { COPY_FILE, DATABASE_FILE, FAMILY, isUuid } from './layout'

export type { HistoryOnlyGate }

export const MANIFEST_FORMAT = 'brobot-checkpoint'
export const JOURNAL_FORMAT = 'brobot-restore'
export const GATE_FORMAT = 'brobot-history-only'

const CHECKPOINT_REASONS = [
  'first-start-of-release',
  'before-migration',
  'after-compaction',
] as const
export type CheckpointReason = (typeof CHECKPOINT_REASONS)[number]

/** Whether a restore installs a state file with the database or leaves the live one in place. */
export const RESTORE_RULES = ['with-the-database', 'kept-current'] as const
export type RestoreRule = (typeof RESTORE_RULES)[number]

/** The journal's steps, in order. The journal names each one once its work is done. */
export const STEPS = ['planned', 'staged', 'gate-installed', 'moving', 'installed', 'done'] as const
export type Step = (typeof STEPS)[number]

export type RestoreKind = 'restore' | 'return'

/** What a journal participant is: the database's main file, one of its sidecars, or a state file. */
const PARTICIPANT_ROLES = ['database', 'sidecar', 'state'] as const
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number]

/** One applied migration, as the migrator records it: its journal `when` and its sha256. */
export interface Migration {
  readonly createdAt: number
  readonly hash: string
}

/** A file as a record knows it: there with these bytes (full sha256, hex), or not there. */
export type FileState =
  { readonly present: true; readonly sha256: string } | { readonly present: false }

export interface CheckpointManifest {
  readonly format: typeof MANIFEST_FORMAT
  readonly version: 1
  /** The checkpoint's folder name. */
  readonly id: string
  /** ISO. */
  readonly createdAt: string
  /** The content of `backups/workspace-id` when the copy was made. */
  readonly workspaceId: string
  readonly reason: CheckpointReason
  readonly madeBy: { readonly appVersion: string; readonly build: string | null }
  readonly database: {
    readonly file: typeof COPY_FILE
    readonly bytes: number
    readonly sha256: string
    readonly compression?: 'gzip'
    readonly uncompressedBytes?: number
    readonly uncompressedSha256?: string
    /** Read from the closed source's migration record, oldest first. */
    readonly migrations: readonly Migration[]
  }
  /** Every app state file, copied beside the database, or recorded as absent. */
  readonly files: readonly ManifestFile[]
}

export type ManifestFile =
  | { readonly name: string; readonly present: false }
  | {
      readonly name: string
      readonly present: true
      readonly bytes: number
      readonly sha256: string
    }

export interface Participant {
  readonly live: string
  readonly role: ParticipantRole
  /** Where the live file is set aside. */
  readonly aside: string
  /** Where the file that replaces it waits. */
  readonly incoming: string
  /** The live file before the swap. */
  readonly was: FileState
  /** The live file after it. */
  readonly becomes: FileState
}

export interface RestoreJournal {
  readonly format: typeof JOURNAL_FORMAT
  readonly version: 1
  /** The restore's id, which names its staged and preserved folders. */
  readonly id: string
  readonly kind: RestoreKind
  readonly checkpointId: string
  /** ISO. */
  readonly startedAt: string
  /** The last step whose work is done. */
  readonly step: Step
  /** The database family's four names and each state file restored with the database. */
  readonly participants: readonly Participant[]
}

export type Parsed<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

export function parseManifest(text: string): Parsed<CheckpointManifest> {
  return parseWith(text, MANIFEST_FORMAT, readManifest)
}

export function parseJournal(text: string): Parsed<RestoreJournal> {
  return parseWith(text, JOURNAL_FORMAT, readJournal)
}

export function parseGate(text: string): Parsed<HistoryOnlyGate> {
  return parseWith(text, GATE_FORMAT, readGate)
}

/** The record as file text. */
export function serializeManifest(manifest: CheckpointManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

export function serializeJournal(journal: RestoreJournal): string {
  return `${JSON.stringify(journal, null, 2)}\n`
}

export function serializeGate(gate: HistoryOnlyGate): string {
  return `${JSON.stringify(gate, null, 2)}\n`
}

/** The id in `backups/workspace-id`, or null when the text is not one. */
export function parseWorkspaceId(text: string): string | null {
  const id = text.trim()
  return isUuid(id) ? id : null
}

/** Whether two file states say the same: both absent, or both present with the same bytes. */
export function sameState(a: FileState, b: FileState): boolean {
  return a.present ? b.present && a.sha256 === b.sha256 : !b.present
}

/** A participant's role, from its live name. */
export function roleOf(live: string): ParticipantRole {
  if (live === DATABASE_FILE) return 'database'
  return FAMILY.includes(live) ? 'sidecar' : 'state'
}

class Refusal extends Error {}

function refuse(reason: string): never {
  throw new Refusal(reason)
}

type Fields = Readonly<Record<string, unknown>>

/** The record as JSON, of the format and version this build reads, with the fields it reads. */
function parseWith<T>(text: string, format: string, read: (record: Fields) => void): Parsed<T> {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'it is not JSON' }
  }
  try {
    const record = fields(value, 'the record')
    if (record.format !== format) refuse(`its format is not "${format}"`)
    if (record.version === undefined) refuse('it has no version')
    if (record.version !== 1) {
      refuse(`its version is ${JSON.stringify(record.version)}, and this build reads version 1`)
    }
    read(record)
    return { ok: true, value: record as unknown as T }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message }
    throw error
  }
}

function fields(value: unknown, where: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    refuse(`${where} is not an object`)
  }
  return value as Fields
}

function ofType(record: Fields, key: string, type: 'string' | 'number' | 'boolean', where: string) {
  if (typeof record[key] !== type) refuse(`${where}.${key} is not a ${type}`)
}

function nested(record: Fields, key: string, where: string): Fields {
  return fields(record[key], `${where}.${key}`)
}

function list(record: Fields, key: string, where: string): readonly unknown[] {
  const value = record[key]
  if (!Array.isArray(value)) refuse(`${where}.${key} is not a list`)
  return value
}

function oneOf(record: Fields, key: string, values: readonly string[], where: string) {
  if (!values.includes(record[key] as string)) {
    refuse(`${where}.${key} is not one of ${values.join(', ')}`)
  }
}

function fileState(record: Fields, where: string): void {
  ofType(record, 'present', 'boolean', where)
  if (record.present === true) ofType(record, 'sha256', 'string', where)
}

function readManifest(record: Fields): void {
  const where = 'manifest'
  for (const key of ['id', 'createdAt', 'workspaceId'] as const)
    ofType(record, key, 'string', where)
  oneOf(record, 'reason', CHECKPOINT_REASONS, where)
  ofType(nested(record, 'madeBy', where), 'appVersion', 'string', `${where}.madeBy`)
  const database = nested(record, 'database', where)
  ofType(database, 'bytes', 'number', `${where}.database`)
  ofType(database, 'sha256', 'string', `${where}.database`)
  if (database.compression !== undefined) {
    oneOf(database, 'compression', ['gzip'], `${where}.database`)
    ofType(database, 'uncompressedBytes', 'number', `${where}.database`)
  }
  list(database, 'migrations', `${where}.database`).forEach((entry, index) => {
    const here = `${where}.database.migrations[${String(index)}]`
    const migration = fields(entry, here)
    ofType(migration, 'createdAt', 'number', here)
    ofType(migration, 'hash', 'string', here)
  })
  list(record, 'files', where).forEach((entry, index) => {
    const here = `${where}.files[${String(index)}]`
    const one = fields(entry, here)
    ofType(one, 'name', 'string', here)
    ofType(one, 'present', 'boolean', here)
    if (one.present === true) ofType(one, 'bytes', 'number', here)
  })
}

function readJournal(record: Fields): void {
  const where = 'journal'
  for (const key of ['id', 'checkpointId', 'startedAt'] as const)
    ofType(record, key, 'string', where)
  oneOf(record, 'kind', ['restore', 'return'], where)
  oneOf(record, 'step', STEPS, where)
  list(record, 'participants', where).forEach((entry, index) => {
    const here = `${where}.participants[${String(index)}]`
    const one = fields(entry, here)
    for (const key of ['live', 'aside', 'incoming'] as const) ofType(one, key, 'string', here)
    oneOf(one, 'role', PARTICIPANT_ROLES, here)
    fileState(nested(one, 'was', here), `${here}.was`)
    fileState(nested(one, 'becomes', here), `${here}.becomes`)
  })
}

function readGate(record: Fields): void {
  const where = 'gate'
  for (const key of ['restoreId', 'checkpointId', 'checkpointCreatedAt', 'preserved'] as const) {
    ofType(record, key, 'string', where)
  }
  for (const key of ['installed', 'preservedFiles'] as const) {
    const entries = list(record, key, where).map((entry, index) => {
      const here = `${where}.${key}[${String(index)}]`
      const one = fields(entry, here)
      ofType(one, 'live', 'string', here)
      fileState(one, here)
      return one
    })
    // Without the database's entry a return would take edits made since the restore for the
    // state it expects, and delete them.
    if (!entries.some((one) => one.live === DATABASE_FILE && one.present === true)) {
      refuse(`${where}.${key} leaves out ${DATABASE_FILE}`)
    }
  }
}
