import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { freemem } from 'node:os'
import type { AppDatabase } from './connection'
import { TURN_ENDING_EVIDENCE_INDEX, TURN_ENDING_EVIDENCE_TERM } from './turn-ending-evidence'
import { CARD_TARGET } from './card-target-index'
import { PIECES_COVER_INDEX, QUESTIONS_COVER_INDEX, ROUTED_COVER_INDEX } from './fold-cover-indexes'
import { inTheSchema } from './statements'
import { LAST_ENDING_INDEX } from './last-ending-index'
import { QUEUED_MESSAGE_INDEX } from './queued-message-rows'
import { ROUTED_STATUS_INDEX } from './routed-status-index'
import { TURN_FOLD_INDEX } from './turn-fold-index'

/** The conversation a routed question was passed up to, when its row reads as JSON. */
export const ROUTED_PARENT = `(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.parent') END)`
/** Who a routed question went to, when its row reads as JSON. */
export const ROUTED_TO = `(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.to') END)`

/**
 * Each index added here is built at the next start of every workspace that lacks it. One on `events` reads the whole table
 * once: about 35 seconds at 23 GB, with the update window showing its step meanwhile.
 */
const INDEXES = [
  {
    name: TURN_ENDING_EVIDENCE_INDEX,
    on: `events(turn_id, ordinal) WHERE ${TURN_ENDING_EVIDENCE_TERM}`,
  },
  {
    name: CARD_TARGET.index,
    on: `events(session_id, generation, ${CARD_TARGET.category}, ${CARD_TARGET.key}, ordinal)
         WHERE ${CARD_TARGET.term}`,
  },
  {
    name: 'events_request_parent_idx',
    on: `events(${ROUTED_PARENT}, session_id)
         WHERE type = 'request_routed' AND ${ROUTED_PARENT} IS NOT NULL`,
  },
  {
    name: 'events_request_routed_to_idx',
    // Leads with the type so the planner takes it over the other type index.
    on: `events(type, session_id, ${ROUTED_PARENT})
         WHERE type = 'request_routed' AND ${ROUTED_TO} IS NOT 'a-person'`,
  },
  QUEUED_MESSAGE_INDEX,
  TURN_FOLD_INDEX,
  ROUTED_STATUS_INDEX,
  PIECES_COVER_INDEX,
  ROUTED_COVER_INDEX,
  QUESTIONS_COVER_INDEX,
  LAST_ENDING_INDEX,
]

/** Indexes an earlier build made that no read uses now; each costs a write on every row it holds. */
const RETIRED_INDEXES = [
  'events_wait_cover_idx',
  // They held keys their reads never take.
  'events_pieces_cover_idx',
  'events_routed_cover_idx',
  'events_questions_cover_idx',
  // The questions read takes nearly the whole row, so trimming it saved nothing.
  'events_questions_keys_idx',
]

const secondsSince = (began: number): string => ((performance.now() - began) / 1000).toFixed(1)

const READ_AHEAD_PIECE = 4 * 1024 * 1024

/**
 * A build reads nearly the whole file in small pieces, each a random read, which a disk whose cache is cold serves at a few
 * megabytes a second: 10 minutes for an 11 GB file on a hosted Windows machine, against 28 s to read the file once in large
 * pieces and 6 s to build once it is cached. So before the first build the file is read through once, only when it is
 * smaller than the memory free now (otherwise it would not stay cached, and the pass would only add to the time). It only
 * reads; if it cannot, the indexes are built as before.
 *
 * Only on Windows, where this was measured and where a handle opened and closed on the file leaves SQLite's own locks alone:
 * on a Mac or Linux, closing any handle to a file ends every lock the process holds on it, SQLite's included.
 */
function readTheFileAhead(
  db: AppDatabase,
  said: (line: string) => void,
  freeMemory: () => number,
): void {
  if (process.platform !== 'win32') return
  const began = performance.now()
  let file: number | undefined
  try {
    const size = statSync(db.name).size
    if (size >= freeMemory()) {
      said(
        `did not read the file through before the indexes: its ${Math.round(size / 1e6)} MB do not fit the memory free now`,
      )
      return
    }
    file = openSync(db.name, 'r')
    const piece = Buffer.allocUnsafe(READ_AHEAD_PIECE)
    while (readSync(file, piece, 0, piece.length, null) > 0) continue
    said(
      `read the file through once before the indexes, ${Math.round(size / 1e6)} MB, in ${secondsSince(began)} s`,
    )
  } catch (error) {
    said(
      `could not read the file through before the indexes (${error instanceof Error ? error.message : String(error)}); they are built without`,
    )
  } finally {
    if (file !== undefined) closeSync(file)
  }
}
const pagesInUse = (db: AppDatabase): number =>
  Number(db.pragma('page_count', { simple: true })) -
  Number(db.pragma('freelist_count', { simple: true }))

/**
 * Lets routing and direct card navigation seek their event keys. They change no data and are not migrations, so no recovery copy is made for
 * them and an older build opens the database and ignores them. If one cannot be created, opening continues with a warning and retries next time.
 * Routing can use slower reads; direct card navigation needs its index.
 *
 * An index that exists is never rebuilt, so one whose definition changes takes a new name, and the old name goes on the retired list.
 * Each index built or dropped is said with its time, and a build with the space it took. Before each build, `building` is told how
 * many of the missing indexes are built and how many were missing when this open began. When any is missing, the file is first read
 * through once ({@link readTheFileAhead}), on Windows, if `freeMemory()` says it fits.
 */
export function createRoutingParentIndex(
  db: AppDatabase,
  warn: (line: string) => void = console.warn,
  said: (line: string) => void = () => undefined,
  building: (done: number, total: number) => void = () => undefined,
  freeMemory: () => number = freemem,
): void {
  const failed = (doing: string, began: number, error: unknown) =>
    warn(
      `database: the index ${doing} after ${secondsSince(began)} s (${error instanceof Error ? error.message : String(error)}); some reads may fail or take longer until the next open tries again`,
    )
  for (const name of RETIRED_INDEXES) {
    if (!inTheSchema(db, 'index', name)) continue
    const began = performance.now()
    try {
      db.exec(`DROP INDEX ${name}`)
      said(`dropped the index ${name}, which no read uses now, in ${secondsSince(began)} s`)
    } catch (error) {
      failed(`${name} could not be dropped`, began, error)
    }
  }
  const missing = INDEXES.filter(({ name }) => !inTheSchema(db, 'index', name))
  if (missing.length > 0) readTheFileAhead(db, said, freeMemory)
  for (const [done, { name, on }] of missing.entries()) {
    building(done, missing.length)
    const began = performance.now()
    const pages = pagesInUse(db)
    try {
      db.exec(`CREATE INDEX ${name} ON ${on}`)
      const bytes = (pagesInUse(db) - pages) * Number(db.pragma('page_size', { simple: true }))
      said(`built the index ${name} in ${secondsSince(began)} s, ${Math.round(bytes / 1e6)} MB`)
    } catch (error) {
      failed(`${name} could not be created`, began, error)
    }
  }
}
