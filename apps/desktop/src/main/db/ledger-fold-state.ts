import type { AppDatabase } from './connection'
import type { SkipNote } from '../../shared/rows-unread'
import type { TranscriptEvent } from '../../shared/conversation-events'
import { FOLD_EVENT_TYPES, FOLD_TERM } from './fold-index'
import { foldWatchTriggers, watchFoldWrites } from './fold-write-watch'
import { WORKER_KEEPS_ITS_HINT } from './optional-indexes'

/** One ledger's kept fold: the generation and newest fold row it was read at, and its answer. */
export interface KeptFold<T> {
  readonly generation: number
  readonly newest: number | null
  readonly answer: T
}
export type SnapshotFoldAnswers = Map<string, Map<string, KeptFold<unknown>>> & {
  /** Told of each ledger folded whole, neither kept nor carried forward, and how long it took. */
  readonly noteWholeFold?: (kind: string, sessionId: string, ms: number) => void
}
type CarriedForward<T> = (sessionId: string, generation: number, after: number, held: T) => T | null

/**
 * Reconciliation walks conversations in a fixed order, so with more of them than this each would
 * be dropped before its next read.
 */
export const KEPT_FOLDS_AT_MOST = 20_000

export function createLedgerFoldState(
  db: AppDatabase,
  connection: AppDatabase,
  activeGeneration: (sessionId: string) => number,
  oneSnapshot: boolean,
  theFoldIndexHolds: (statement: { readonly source: string }) => void,
  invalidateWorkReads: (sessionId: string) => void,
  invalidateAllWorkReads: () => void,
  snapshotAnswers?: SnapshotFoldAnswers,
) {
  let ownFoldWrite: { session: string; generation: number; ordinal: number } | null = null
  let foldsWatched: 'not-yet' | 'yes' | 'never' = 'not-yet'
  let foldsSeenAt: unknown = null
  const selectDataVersion = db.prepare(`SELECT data_version AS version FROM pragma_data_version`)
  // Another connection's commits, and how many of this store's fold triggers are still on `events`.
  const selectWhatTheFoldsKnow = db.prepare(
    `SELECT data_version AS version,
            (SELECT count(*) FROM sqlite_temp_master
              WHERE type = 'trigger' AND tbl_name = 'events' AND name IN (?, ?, ?)) AS watching
       FROM pragma_data_version`,
  )
  function aFoldRowWasWritten(
    session: unknown,
    generation: unknown,
    ordinal: unknown,
    inserted: boolean,
  ): void {
    try {
      const own = ownFoldWrite
      ownFoldWrite = null
      if (
        inserted &&
        own !== null &&
        own.session === session &&
        own.generation === generation &&
        own.ordinal === ordinal
      )
        return
      if (typeof session !== 'string') return
      forgetTheKeptFoldsOf(session)
      invalidateWorkReads(session)
    } catch {
      // A store whose making failed keeps nothing.
    }
  }
  function theFoldsMayBeKept(): boolean {
    if (oneSnapshot) return true
    if (db.inTransaction) return false
    if (!watchTheFolds()) return false
    const known = selectWhatTheFoldsKnow.get(...foldWatchTriggers(aFoldRowWasWritten)) as {
      version: number
      watching: number
    }
    if (known.watching !== 3) {
      // Something took the watch away: nothing kept by it is trusted, and it is put back.
      forgetEveryFold()
      foldsWatched = 'not-yet'
      return watchTheFolds()
    }
    if (known.version !== foldsSeenAt) {
      forgetEveryFold()
      foldsSeenAt = known.version
    }
    return true
  }
  /**
   * Inside a store transaction a fold kept before it may still answer, when it is current: every
   * write on this connection forgets the folds of the conversation it touched, inside a
   * transaction too, so a rollback only undoes writes whose folds are already gone. Nothing folded
   * inside it is kept, and nothing kept is carried forward there.
   */
  function theKeptFoldsMayAnswer(): boolean {
    if (oneSnapshot || !db.inTransaction) return theFoldsMayBeKept()
    if (foldsWatched !== 'yes') return false
    const known = selectWhatTheFoldsKnow.get(...foldWatchTriggers(aFoldRowWasWritten)) as {
      version: number
      watching: number
    }
    return known.watching === 3 && known.version === foldsSeenAt
  }
  function forgetEveryFold(): void {
    for (const kept of keptFolds) kept.clear()
    invalidateAllWorkReads()
  }
  function watchTheFolds(): boolean {
    if (foldsWatched !== 'not-yet' || db.inTransaction) return foldsWatched === 'yes'
    if (db.readonly || db.pragma('query_only', { simple: true }) === 1) {
      foldsWatched = 'never'
      return false
    }
    if (!watchFoldWrites(connection, aFoldRowWasWritten)) return false
    foldsWatched = 'yes'
    foldsSeenAt = (selectDataVersion.get() as { version: number }).version
    return true
  }
  watchTheFolds()

  // A kept answer stays current while this is unchanged. Asked once per conversation by every
  // window read: without its hint a worker lets SQLite plan it, about half a millisecond a call.
  const selectNewestFoldRow = db.prepare(
    `${WORKER_KEEPS_ITS_HINT}SELECT max(ordinal) AS through FROM events
        INDEXED BY events_fold_idx
      WHERE ${FOLD_TERM} AND session_id = ? AND generation = ?`,
  )
  theFoldIndexHolds(selectNewestFoldRow)

  const snapshotHeads = new Map<string, { generation: number; newest?: number | null }>()
  function snapshotHead(sessionId: string): { generation: number; newest?: number | null } {
    const known = oneSnapshot ? snapshotHeads.get(sessionId) : undefined
    if (known !== undefined) return known
    const head = { generation: activeGeneration(sessionId) }
    if (oneSnapshot) {
      snapshotHeads.set(sessionId, head)
      if (snapshotHeads.size > KEPT_FOLDS_AT_MOST) {
        const oldest = snapshotHeads.keys().next().value
        if (oldest !== undefined) snapshotHeads.delete(oldest)
      }
    }
    return head
  }

  function generationOf(sessionId: string): number {
    return oneSnapshot ? snapshotHead(sessionId).generation : activeGeneration(sessionId)
  }

  function foldHead(sessionId: string): { generation: number; newest: number | null } {
    const head = snapshotHead(sessionId)
    if (head.newest === undefined)
      head.newest =
        (
          selectNewestFoldRow.get(sessionId, head.generation) as
            { through: number | null } | undefined
        )?.through ?? null
    return { generation: head.generation, newest: head.newest }
  }

  function keptUntilItsLedgerGrows<T>(
    foldWhole: (sessionId: string, noteSkip?: SkipNote) => T,
    carriedForward?: CarriedForward<T>,
    snapshotKey?: string,
  ): ((sessionId: string, noteSkip?: SkipNote) => T) & {
    forget(sessionId: string): void
  } {
    const folded = ((snapshotKey === undefined ? undefined : snapshotAnswers?.get(snapshotKey)) ??
      new Map()) as Map<string, KeptFold<T>>
    if (snapshotKey !== undefined) snapshotAnswers?.set(snapshotKey, folded)
    keptFolds.push(folded)
    const note = snapshotAnswers?.noteWholeFold
    // Each fold made whole is timed for `noteWholeFold`.
    const fold =
      note === undefined || snapshotKey === undefined
        ? foldWhole
        : (sessionId: string, noteSkip?: SkipNote): T => {
            const began = performance.now()
            try {
              return foldWhole(sessionId, noteSkip)
            } finally {
              note(snapshotKey, sessionId, performance.now() - began)
            }
          }
    const keep = (sessionId: string, kept: KeptFold<T>): void => {
      // Most recently used last, so the cap drops the conversation unread longest.
      folded.delete(sessionId)
      folded.set(sessionId, kept)
      if (folded.size > KEPT_FOLDS_AT_MOST) {
        const oldest = folded.keys().next().value
        if (oldest !== undefined) folded.delete(oldest)
      }
    }
    // The same answer, only where it is kept and still current: this read never makes the fold.
    onlyIfKept.set(foldWhole, (sessionId) => {
      if (!theKeptFoldsMayAnswer()) return null
      const { generation, newest } = foldHead(sessionId)
      const held = folded.get(sessionId)
      return held?.generation === generation && held.newest === newest
        ? { answer: held.answer }
        : null
    })
    // Without `noteSkip` there is no telling whether the fold read every row, so such a read
    // keeps nothing.
    const read = (sessionId: string, noteSkip?: SkipNote): T => {
      if (!theKeptFoldsMayAnswer()) return fold(sessionId, noteSkip)
      const { generation, newest } = foldHead(sessionId)
      const held = folded.get(sessionId)
      if (held?.generation === generation) {
        if (held.newest === newest) {
          keep(sessionId, held)
          return held.answer
        }
        if (
          carriedForward !== undefined &&
          (oneSnapshot || !db.inTransaction) &&
          newest !== null &&
          newest > (held.newest ?? -1)
        ) {
          let answer: T | null
          try {
            answer = carriedForward(sessionId, generation, held.newest ?? -1, held.answer)
          } catch {
            answer = null
          }
          if (answer !== null) {
            keep(sessionId, { generation, newest, answer })
            return answer
          }
          folded.delete(sessionId)
        }
      }
      if (noteSkip === undefined) return fold(sessionId)
      let readEveryRow = true
      const answer = fold(sessionId, (ordinal, cause) => {
        readEveryRow = false
        noteSkip(ordinal, cause)
      })
      if (readEveryRow && (oneSnapshot || !db.inTransaction))
        keep(sessionId, { generation, newest, answer })
      return answer
    }
    return Object.assign(read, { forget: (sessionId: string) => void folded.delete(sessionId) })
  }

  const keptFolds: Map<string, KeptFold<unknown>>[] = []
  // Each kept fold's read that answers only from what is kept ({@link theKeptOnly}).
  const onlyIfKept = new Map<unknown, (sessionId: string) => { readonly answer: unknown } | null>()
  function theKeptOnly<T>(
    fold: (sessionId: string, noteSkip?: SkipNote) => T,
  ): (sessionId: string) => T | null {
    return (sessionId) => {
      const kept = onlyIfKept.get(fold)?.(sessionId) ?? null
      return kept === null ? null : (kept.answer as T)
    }
  }
  // The event types a ledger fold reads.
  const A_FOLD_READS_IT: ReadonlySet<string> = new Set(FOLD_EVENT_TYPES)
  /** With `ordinal`, forgets only the folds whose newest row is at or after it. */
  function forgetTheKeptFoldsOf(sessionId: string, ordinal?: number): void {
    for (const kept of keptFolds) {
      const newest = kept.get(sessionId)?.newest
      if (newest === undefined) continue
      if (ordinal === undefined || (newest !== null && ordinal <= newest)) kept.delete(sessionId)
    }
  }

  function invalidateForAppend(sessionId: string, ordinal: number, event: TranscriptEvent): void {
    if (A_FOLD_READS_IT.has(event.type)) forgetTheKeptFoldsOf(sessionId, ordinal)
  }

  function markOwnAppend(
    sessionId: string,
    generation: number,
    ordinal: number,
    event: TranscriptEvent,
  ): void {
    ownFoldWrite = A_FOLD_READS_IT.has(event.type)
      ? { session: sessionId, generation, ordinal }
      : null
  }

  return {
    generationOf,
    invalidateForAppend,
    markOwnAppend,
    forgetTheKeptFoldsOf,
    theFoldsMayBeKept,
    keptUntilItsLedgerGrows,
    theKeptOnly,
  }
}
