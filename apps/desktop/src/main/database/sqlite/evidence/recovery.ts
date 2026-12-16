import Database from 'better-sqlite3'
import { observeDatabaseMemory } from '../../../database-memory'
import { gzipCheckpoint, type PlainDatabaseFacts } from '../../../recovery/checkpoint-compression'
import { checkFreeSpace } from '../../../recovery/checkpoint-space'
import type { Migration } from '../../../recovery/contract'
import {
  migrationsRecordedIn,
  sameMigrations,
  type MigrationsOnDisk,
} from '../../../recovery/database-facts'
import { nodeFs, type RecoveryFs } from '../../../recovery/files'

/**
 * What a step on the live database found: its journal mode after, its size when read, and its
 * migrations after the switch to DELETE.
 */
export type LiveJournal =
  | {
      readonly kind: 'set'
      readonly mode: string
      readonly bytes?: number
      readonly migrations?: MigrationsOnDisk
    }
  | {
      readonly kind: 'failed'
      readonly message: string
      /** A quit ended the worker; any answer it sent is not taken, so the step may not be made. */
      readonly closing?: true
    }

/**
 * `read` reads its size and journal mode; `delete` folds its WAL into the file; `wal` switches it
 * back. Each opens the closed live file on a normal handle, which rolls back what a killed write
 * left, as a read-only one cannot.
 */
export type LiveJournalStep = 'read' | 'delete' | 'wal'

/** Runs a step on the closed live database. */
export type SwitchLiveJournal = (file: string, step: LiveJournalStep) => Promise<LiveJournal>

/** The step itself, run on whichever thread calls it: a write that can wait on the disk. */
export function switchLiveJournal(file: string, mode: LiveJournalStep): LiveJournal {
  try {
    const source = new Database(file, { fileMustExist: true })
    observeDatabaseMemory(source, 'recovery-source')
    try {
      if (mode === 'read') {
        return {
          kind: 'set',
          mode: String(source.pragma('journal_mode', { simple: true })),
          bytes:
            Number(source.pragma('page_count', { simple: true })) *
            Number(source.pragma('page_size', { simple: true })),
        }
      }
      if (mode === 'wal') {
        source.pragma('journal_mode = WAL')
        return { kind: 'set', mode }
      }
      const now = String(source.pragma('journal_mode = DELETE', { simple: true }))
      return now === 'delete'
        ? { kind: 'set', mode: now, migrations: migrationsRecordedIn(source) }
        : { kind: 'set', mode: now }
    } finally {
      source.close()
    }
  } catch (error) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) }
  }
}

const onThisThread: SwitchLiveJournal = (file, mode) =>
  Promise.resolve(switchLiveJournal(file, mode))

const NOT_READ: MigrationsOnDisk = {
  kind: 'unreadable',
  detail: 'its migration record was not read',
}

interface DatabaseSnapshotPlan {
  readonly bytes: number
  /** `copyBytes` is what the compressed copy is expected to take; the whole size by default. */
  copyTo(
    copy: string,
    copyBytes?: number,
  ): Promise<PlainDatabaseFacts & { migrations: readonly Migration[] }>
}

export async function prepareDatabaseSnapshot(
  file: string,
  options: {
    readonly fs?: RecoveryFs
    readonly signal?: AbortSignal
    readonly expectedMigrations?: readonly Migration[]
    readonly userData: string
    readonly freeBytes: (path: string) => number | null
    /** What copies being replaced give back once this one is complete. */
    readonly credit?: () => number
    /** Where the live journal switches run; on this thread unless a worker is given. */
    readonly liveJournal?: SwitchLiveJournal
  },
): Promise<DatabaseSnapshotPlan> {
  const fs = options.fs ?? nodeFs
  const liveJournal = options.liveJournal ?? onThisThread
  const read = await liveJournal(file, 'read')
  if (read.kind === 'failed') throw new Error(read.message)
  if (read.bytes === undefined) throw new Error('The live database did not say its size.')
  const bytes = read.bytes
  const wasWal = read.mode === 'wal'
  /**
   * As it was before the copy. A worker a quit has stopped does not switch it, so this thread does.
   * Any other failure is the worker's to report: repeating its disk write here would block the window.
   */
  const switchBackToWal = async (): Promise<void> => {
    const restored = await liveJournal(file, 'wal')
    const again =
      restored.kind === 'failed' && restored.closing ? switchLiveJournal(file, 'wal') : restored
    if (again.kind === 'failed') throw new Error(again.message)
  }
  return {
    bytes,
    copyTo: async (copy, copyBytes = bytes) => {
      options.signal?.throwIfAborted()
      try {
        const switched = await liveJournal(file, 'delete')
        if (switched.kind === 'failed') throw new Error(switched.message)
        if (switched.mode !== 'delete')
          throw new Error(
            'The live database must be closed before its recovery copy is compressed.',
          )
        const recorded = switched.migrations ?? NOT_READ
        if (recorded.kind !== 'recorded')
          throw new Error('The live database has no readable migration record.')
        if (
          options.expectedMigrations &&
          !sameMigrations(recorded.migrations, options.expectedMigrations)
        )
          throw new Error('The live database does not record the migrations admitted at startup.')
        checkFreeSpace(options.userData, copyBytes, options.freeBytes, options.credit?.() ?? 0)
        const plain = await gzipCheckpoint(file, copy, fs, options.signal)
        if (plain.bytes !== bytes)
          throw new Error(
            'The closed database changed size while its recovery copy was compressed.',
          )
        return { ...plain, migrations: recorded.migrations }
      } finally {
        if (wasWal) await switchBackToWal()
      }
    },
  }
}
