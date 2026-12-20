import { deserialize, serialize } from 'node:v8'
import { z } from 'zod'
import type { AppDatabase } from './connection'
import { buildIdentity } from '../build-identity'
import { FOLD_TERM, FOLD_TYPE_LIST } from './fold-index'
import type { KeptFold, SnapshotFoldAnswers } from './ledger-fold-state'

/**
 * Each conversation's window folds kept at their head, so a restart refolds only ledgers that
 * moved. A kept fold is used only if made by this build and matching generation, newest fold row
 * and fold-row count; a trigger deletes a ledger's kept folds when a fold row is updated in place.
 * Derived: deleting it costs one full fold.
 */
const CHECKPOINT_TABLE = 'window_fold_checkpoint'

/**
 * Rows per checkpoint write; the writer yields between batches. A write also removes at most this
 * many rows another build made: a new build's rows replace the old ones in place, (conversation,
 * fold) being the key, and the rest go a write at a time, never in one long delete.
 */
export const WINDOW_CHECKPOINT_ROWS_AT_ONCE = 100
const WINDOW_CHECKPOINT_WRITE_BYTES = 1024 * 1024

/** End of one write or retirement batch. An indivisible large answer goes by itself. */
export function checkpointBatchEnd<T>(
  rows: readonly T[],
  start: number,
  sizeOf: (row: T) => number,
): number {
  let end = start
  let bytes = 0
  while (end < rows.length && end - start < WINDOW_CHECKPOINT_ROWS_AT_ONCE) {
    bytes += sizeOf(rows[end]!)
    if (end > start && bytes > WINDOW_CHECKPOINT_WRITE_BYTES) break
    end++
  }
  return end
}

/**
 * Answer bytes after which one checkpoint read stops, the row that reaches them included; later
 * reads offer the rest. A new build saves nothing yet, and every kept fold at once outgrew the
 * worker.
 */
export const WINDOW_CHECKPOINT_BYTES_AT_ONCE = 16 * 1024 * 1024

/**
 * The only folds the checkpoint keeps; rows for any other fold are ignored. The incidents read's
 * reconciliation and waiting-message folds are among them, or the first incidents read after a
 * restart folds every conversation again, with the list queued behind it (1507).
 */
const CHECKPOINT_FOLDS: readonly string[] = [
  'pieces',
  'routes',
  'question-states',
  'reconciliation',
  'messages',
]

const TABLE = `CREATE TABLE IF NOT EXISTS ${CHECKPOINT_TABLE} (
  fold TEXT NOT NULL,
  session_id TEXT NOT NULL,
  made_by TEXT NOT NULL,
  generation INTEGER NOT NULL,
  newest INTEGER,
  fold_rows INTEGER NOT NULL,
  answer BLOB NOT NULL,
  PRIMARY KEY (session_id, fold)
) WITHOUT ROWID`

/** One ledger's fold head: its newest fold row and how many fold rows it has. */
export interface FoldHead {
  readonly generation: number
  readonly newest: number | null
  readonly rows: number
}

/**
 * One kept fold as written, with the head it was read at. The answer is V8-serialized: an object
 * the answer reaches twice (a piece row in the answer, the fold's rows and its open map) is written
 * once and read back shared, as the cold fold holds it.
 */
export const checkpointRow = z
  .object({
    fold: z.string().min(1),
    sessionId: z.string().min(1),
    generation: z.number().int().nonnegative().safe(),
    newest: z.number().int().nonnegative().safe().nullable(),
    rows: z.number().int().nonnegative().safe(),
    answer: z.instanceof(Uint8Array),
    /** Bytes of the existing answer at this key, if any, freed by the upsert. */
    replacedBytes: z.number().int().nonnegative().safe().optional(),
  })
  .strict()
/** One source for the row and the worker's reply schema: a field added here is accepted there. */
export type CheckpointRow = Readonly<z.infer<typeof checkpointRow>>

/**
 * This build's commit, or undefined for an uncommitted or dirty build; callers then skip the
 * checkpoint.
 */
export function checkpointMaker(): string | undefined {
  const build = buildIdentity()
  return build.commit === '' || build.dirty ? undefined : build.commit
}

const REWRITTEN = `CREATE TRIGGER IF NOT EXISTS window_fold_checkpoint_rewritten
AFTER UPDATE ON events
WHEN old.type IN (${FOLD_TYPE_LIST}) OR new.type IN (${FOLD_TYPE_LIST})
BEGIN
  DELETE FROM ${CHECKPOINT_TABLE} WHERE session_id IN (old.session_id, new.session_id);
END`

export function ensureWindowFoldCheckpoint(db: AppDatabase): void {
  if (db.readonly) return
  db.exec(TABLE)
  db.exec(REWRITTEN)
}

/** Every ledger's newest fold row and fold-row count at its active generation (0 when none). */
export function foldHeads(db: AppDatabase): Map<string, FoldHead> {
  const active = new Map(
    (
      db.prepare('SELECT session_id AS id, active FROM derived_generation').all() as {
        id: string
        active: number
      }[]
    ).map((row) => [row.id, row.active]),
  )
  const heads = new Map<string, FoldHead>()
  const rows = db
    .prepare(
      `SELECT session_id AS id, generation, max(ordinal) AS newest, count(*) AS rows
         FROM events INDEXED BY events_fold_idx
        WHERE ${FOLD_TERM}
        GROUP BY session_id, generation`,
    )
    .iterate() as IterableIterator<{ id: string; generation: number; newest: number; rows: number }>
  for (const row of rows)
    if (row.generation === (active.get(row.id) ?? 0))
      heads.set(row.id, { generation: row.generation, newest: row.newest, rows: row.rows })
  return heads
}

/**
 * Seeds `answers` with kept folds made by `madeBy` whose head matches `heads`; skips unparsable
 * rows.
 */
export function seedFromCheckpoint(
  db: AppDatabase,
  madeBy: string,
  heads: ReadonlyMap<string, FoldHead>,
  answers: SnapshotFoldAnswers,
): number {
  if (!present(db)) return 0
  let seeded = 0
  const rows = db
    .prepare(
      `SELECT fold, session_id AS sessionId, generation, newest, fold_rows AS rows, answer
         FROM ${CHECKPOINT_TABLE} WHERE made_by = ?`,
    )
    .iterate(madeBy) as IterableIterator<CheckpointRow>
  for (const row of rows) {
    const head = heads.get(row.sessionId)
    if (
      head === undefined ||
      head.generation !== row.generation ||
      head.newest !== row.newest ||
      head.rows !== row.rows ||
      !CHECKPOINT_FOLDS.includes(row.fold)
    )
      continue
    let answer: unknown
    try {
      answer = deserialize(row.answer)
    } catch {
      continue
    }
    const kept = { generation: row.generation, newest: row.newest, answer }
    answers.get(row.fold)!.set(row.sessionId, kept)
    seeded++
  }
  return seeded
}

/**
 * Kept folds matching `heads`, less those the checkpoint already holds at that head, so a declined
 * batch is offered again, until {@link WINDOW_CHECKPOINT_BYTES_AT_ONCE} is reached. `heads` must
 * come from the snapshot the kept folds were read in.
 */
export function checkpointRowsOf(
  db: AppDatabase,
  madeBy: string,
  answers: SnapshotFoldAnswers,
  heads: ReadonlyMap<string, FoldHead>,
): CheckpointRow[] {
  const saved = present(db)
    ? db.prepare(
        `SELECT made_by AS madeBy, generation, newest, fold_rows AS rows, length(answer) AS bytes
           FROM ${CHECKPOINT_TABLE} WHERE session_id = ? AND fold = ?`,
      )
    : undefined
  const rows: CheckpointRow[] = []
  let bytes = 0
  for (const fold of CHECKPOINT_FOLDS) {
    for (const [sessionId, kept] of answers.get(fold) ?? new Map<string, KeptFold<unknown>>()) {
      const head = heads.get(sessionId)
      if (head === undefined || head.generation !== kept.generation || head.newest !== kept.newest)
        continue
      const previous = saved?.get(sessionId, fold) as
        (FoldHead & { madeBy: string; bytes: number }) | undefined
      if (
        previous?.madeBy === madeBy &&
        previous.generation === kept.generation &&
        previous.newest === kept.newest &&
        previous.rows === head.rows
      )
        continue
      const answer = serialize(kept.answer)
      rows.push({
        fold,
        sessionId,
        generation: kept.generation,
        newest: kept.newest,
        rows: head.rows,
        answer,
        ...(previous === undefined ? {} : { replacedBytes: previous.bytes }),
      })
      bytes += answer.length
      if (bytes >= WINDOW_CHECKPOINT_BYTES_AT_ONCE) return rows
    }
  }
  return rows
}

/** Writes kept folds made by `madeBy`, then removes a bounded batch of rows other builds made. */
export function writeCheckpointRows(
  db: AppDatabase,
  madeBy: string,
  rows: readonly CheckpointRow[],
): void {
  const upsert = db.prepare(
    `INSERT INTO ${CHECKPOINT_TABLE} (fold, session_id, made_by, generation, newest, fold_rows, answer)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (fold, session_id) DO UPDATE SET made_by = excluded.made_by,
       generation = excluded.generation, newest = excluded.newest,
       fold_rows = excluded.fold_rows, answer = excluded.answer`,
  )
  for (const row of rows)
    upsert.run(row.fold, row.sessionId, madeBy, row.generation, row.newest, row.rows, row.answer)
  const old = db
    .prepare(
      `SELECT session_id AS sessionId, fold, length(answer) AS bytes
       FROM ${CHECKPOINT_TABLE} WHERE made_by <> ? LIMIT ?`,
    )
    .all(madeBy, WINDOW_CHECKPOINT_ROWS_AT_ONCE) as {
    sessionId: string
    fold: string
    bytes: number
  }[]
  if (old.length === 0) return
  const remove = db.prepare(`DELETE FROM ${CHECKPOINT_TABLE} WHERE session_id = ? AND fold = ?`)
  const end = checkpointBatchEnd(old, 0, (row) => row.bytes)
  for (const { sessionId, fold } of old.slice(0, end)) remove.run(sessionId, fold)
}

function present(db: AppDatabase): boolean {
  return (
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(CHECKPOINT_TABLE) !== undefined
  )
}
