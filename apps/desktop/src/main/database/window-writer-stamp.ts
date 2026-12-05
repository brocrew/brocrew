import type Database from 'better-sqlite3'
import type { WindowReadQuery } from './window-read-protocol'
import { THREAD_LEAD_EVENT_TYPES } from '../db/session-store'
import { ROUTED_REQUEST_EVENT_TYPES } from '../../shared/routed-request-events'
import { setWindowWriteFence } from '../db/window-write-fence'
import { FOLD_EVENT_TYPES, FOLD_TYPE_LIST } from '../db/fold-index'
import { HISTORY_TYPES } from '../db/event-retention-policy'

export interface WindowWriterStamp {
  readonly writer: object
  readonly watcher: number
  readonly revision: bigint
  readonly dataVersion: bigint
  readonly schemaVersion?: bigint
  readonly at: number
  readonly foldRevision?: bigint
  readonly foldReset?: bigint
  readonly touchedRevision?: bigint
  readonly untracked?: bigint
  /** Moves with every write `revision` counts for a whole reading, but for rows the queue skips. */
  readonly queueRevision?: bigint
}

export type WindowWriterSampler = ((query: WindowReadQuery) => WindowWriterStamp | null) & {
  changedOwners?: (before: WindowWriterStamp, now: WindowWriterStamp) => readonly string[] | null
  /** The conversations whose incident readings a write changed since `before`; `null` if unknown. */
  touchedOwners?: (before: WindowWriterStamp, now: WindowWriterStamp) => readonly string[] | null
}

const terms = (types: readonly string[]) =>
  types.map((type) => `'${type.replaceAll("'", "''")}'`).join(', ')
const selects = (row: string, types: readonly string[]) =>
  `(CASE ${row}.type ${types.map((type) => `WHEN '${type}' THEN 1`).join(' ')} ELSE 0 END)`
const operations = ['INSERT', 'DELETE', 'UPDATE']
const eventTriggers = operations.map((operation) => `window_read_event_${operation}`)
const generationTriggers = operations.map((operation) => `window_read_generation_${operation}`)
const foldTriggers = operations.map((operation) => `window_read_fold_${operation}`)
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
const transcriptOnlyTypes = ['assistant_delta', 'thinking', 'text', 'tool_call', 'tool_result']
// No reading of the person's queue selects these: what an agent is doing now, its context size, and
// rows this build does not know. A running agent writes them all the time.
const queueSkippedTypes = ['activity', 'context_reading', 'unknown']
// History trimming deletes only rows no window reading reads; a deleted fold row still counts.
const deletedUnread = [
  ...new Set([
    ...transcriptOnlyTypes,
    ...HISTORY_TYPES.filter((type) => !FOLD_EVENT_TYPES.includes(type)),
  ]),
]
// Kept folds read fold rows, generations and, of a conversation's own row, only its provider. A new
// row has no ledger yet, so only a changed provider or a deleted row marks its conversation.
const PROVIDER_ROW_READ = ['id', 'provider']
const integer = (value: unknown): value is bigint => typeof value === 'bigint' && value >= 0n

/**
 * The conversations (and, for work, the pieces) a row belongs to, for each table a conversation's
 * incident reading reads besides `events` and `derived_generation`, so a write marks only the
 * readings that asked about one of them.
 * A table read with no conversation of its own marks every reading; any other table is not read.
 */
export const READ_ROW_OWNERS: Readonly<Record<string, (row: string) => readonly string[]>> = {
  turn: (row) => [`${row}.session_id`],
  // A piece's own row is marked by its id: a reading that asked about the piece reads it again.
  work: (row) => [
    `${row}.id`,
    `${row}.owner_session_id`,
    `${row}.given_by_session_id`,
    `(SELECT owner_session_id FROM main.work WHERE id = ${row}.parent_id)`,
  ],
  work_resource: (row) => [
    `${row}.work_id`,
    `${row}.added_by_session_id`,
    `(SELECT owner_session_id FROM main.work WHERE id = ${row}.work_id)`,
    `(SELECT given_by_session_id FROM main.work WHERE id = ${row}.work_id)`,
  ],
  provider_session: (row) => [`${row}.id`, `${row}.parent_session_id`],
  work_legacy_stall_cut: (row) => [`${row}.session_id`],
}
export const READ_WITHOUT_OWNER = ['agent_identity', 'provider_connection', 'work_sequence']

/** Marks `sessions` touched at the next touched revision, when `when` holds. */
const touch = (sessions: readonly string[], when = 'true') => `
  UPDATE window_read_revision SET revision = revision + 1 WHERE id = -4 AND ${when};
  INSERT INTO window_read_touched(session, revision)
    SELECT session, (SELECT revision FROM window_read_revision WHERE id = -4)
      FROM (${sessions.map((session) => `SELECT ${session} AS session`).join(' UNION ')})
     WHERE session IS NOT NULL AND ${when}
    ON CONFLICT(session) DO UPDATE SET revision = excluded.revision;`
const touchedBy = (table: string, rows: readonly string[]) =>
  READ_WITHOUT_OWNER.includes(table)
    ? 'UPDATE window_read_revision SET revision = revision + 1 WHERE id = -5;'
    : READ_ROW_OWNERS[table] === undefined
      ? ''
      : touch(rows.flatMap((row) => READ_ROW_OWNERS[table]!(row)))
const watchers = new WeakMap<
  Database.Database,
  {
    kept: Map<string, number>
    sequence: number
    owner: object
    suspended: number
    failed: boolean
    warnedAt?: number
  }
>()

/** Transactional counters on the writer connection; unrelated content never changes them. */
export function windowWriterSampler(
  db: Database.Database,
  noRetainedCursor: () => boolean,
  now: () => number = Date.now,
): WindowWriterSampler {
  let state = watchers.get(db)
  if (state === undefined) {
    state = { kept: new Map(), sequence: 0, owner: {}, suspended: 0, failed: false }
    watchers.set(db, state)
  }
  const shared = state
  const kept = shared.kept
  const failedReinstall = () => {
    shared.failed = true
    shared.owner = {}
    const at = now()
    if (Number.isFinite(at) && (shared.warnedAt === undefined || at - shared.warnedAt >= 60_000)) {
      shared.warnedAt = at
      console.warn('window writer tracking could not be installed; the next sample will retry')
    }
  }
  let installed = false
  let mainSchema: number | undefined
  let metadataTriggers: string[] = []
  const allTriggers = () => [
    ...eventTriggers,
    ...generationTriggers,
    ...foldTriggers,
    ...metadataTriggers,
  ]
  const candidate = (row: string) => `EXISTS (SELECT 1 FROM main.events
    WHERE type = 'request_routed' AND session_id = ${row}.session_id)`
  const active = (row: string) => `${row}.generation = coalesce(
    (SELECT active FROM main.derived_generation WHERE session_id = ${row}.session_id), 0)`
  const relevant = (row: string) => `(CASE
    WHEN ${row}.type = 'status' AND
      CASE WHEN json_valid(${row}.payload) THEN
        coalesce(json_extract(${row}.payload, '$.type') = 'status' AND
                 json_extract(${row}.payload, '$.state') IN ('working', 'idle'), 0)
      ELSE 0 END THEN 0
    ELSE ${selects(row, ROUTED_REQUEST_EVENT_TYPES)} END)`
  const route = (row: string) => `(${relevant(row)} AND
    (${row}.type = 'request_routed' OR (${active(row)} AND ${candidate(row)})))`
  const lead = (row: string) => `(${selects(row, THREAD_LEAD_EVENT_TYPES)} AND
    session = ${row}.session_id AND before_ordinal > ${row}.ordinal AND ${active(row)})`
  const install = () => {
    if (installed) return
    // REPLACE deletes must fire the same invalidation triggers as explicit deletes.
    db.pragma('recursive_triggers = ON')
    if (
      db
        .prepare(
          "SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = 'window_read_revision'",
        )
        .get() === undefined
    ) {
      kept.clear()
      shared.owner = {}
    } else if (
      db.prepare('SELECT 1 FROM temp.window_read_revision WHERE id = 0').get() === undefined
    ) {
      shared.owner = {}
    }
    db.exec(`CREATE TEMP TABLE IF NOT EXISTS window_read_revision (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, session TEXT, before_ordinal INTEGER,
      revision INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS temp.window_read_revision_session ON window_read_revision(session);
      INSERT OR IGNORE INTO window_read_revision (id, kind) VALUES (0, 'routes');`)
    db.exec(`CREATE TEMP TABLE IF NOT EXISTS window_read_fold_owners (
      session TEXT PRIMARY KEY, revision INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS temp.window_read_fold_owners_revision ON window_read_fold_owners(revision);
      INSERT OR IGNORE INTO window_read_revision (id, kind) VALUES (-1, 'folds'), (-2, 'reset'), (-3, 'complete');`)
    db.exec(`CREATE TEMP TABLE IF NOT EXISTS window_read_touched (
      session TEXT PRIMARY KEY, revision INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS temp.window_read_touched_revision ON window_read_touched(revision);
      INSERT OR IGNORE INTO window_read_revision (id, kind)
        VALUES (-4, 'touched'), (-5, 'untracked'), (-6, 'queue');`)
    for (const operation of operations) {
      const rows =
        operation === 'UPDATE' ? ['OLD', 'NEW'] : [operation === 'INSERT' ? 'NEW' : 'OLD']
      const change = (columns: readonly string[]) =>
        operation === 'UPDATE'
          ? `(${columns.map((column) => `OLD.${column} IS NOT NEW.${column}`).join(' OR ')})`
          : '1'
      const leadsChanged = change(['type', 'payload', 'session_id', 'generation', 'ordinal'])
      const routesChanged = change([
        'type',
        'payload',
        'session_id',
        'generation',
        'ordinal',
        'created_at',
        'turn_id',
        'id',
      ])
      const unread = operation === 'DELETE' ? deletedUnread : transcriptOnlyTypes
      const changedOutside = (types: readonly string[]) =>
        `(${routesChanged} AND (${rows.map((row) => `${row}.type NOT IN (${terms(types)})`).join(' OR ')}))`
      const snapshotChanged = changedOutside(unread)
      const queueChanged = changedOutside([...unread, ...queueSkippedTypes])
      db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS window_read_event_${operation}
        AFTER ${operation} ON main.events
        WHEN ${snapshotChanged} OR (${routesChanged} AND (${rows.map(relevant).join(' OR ')}))
          OR (${leadsChanged} AND (${rows.map((row) => selects(row, THREAD_LEAD_EVENT_TYPES)).join(' OR ')}))
        BEGIN
          UPDATE window_read_revision SET revision = revision + 1 WHERE id = -3 AND ${snapshotChanged};
          UPDATE window_read_revision SET revision = revision + 1 WHERE id = -6 AND ${queueChanged};
          ${touch(
            rows.map((row) => `${row}.session_id`),
            snapshotChanged,
          )}
          UPDATE window_read_revision SET revision = revision + 1
            WHERE id = 0 AND (${rows.map(route).join(' OR ')});
          UPDATE window_read_revision SET revision = revision + 1
            WHERE ${leadsChanged} AND (${rows.map((row) => selects(row, THREAD_LEAD_EVENT_TYPES)).join(' OR ')})
              AND session IN (${rows.map((row) => `${row}.session_id`).join(', ')})
              AND kind = 'leads' AND (${rows.map(lead).join(' OR ')});
        END;`)
      const changed =
        operation === 'UPDATE'
          ? 'WHEN (OLD.active IS NOT NEW.active OR OLD.session_id IS NOT NEW.session_id) AND (OLD.active != 0 OR NEW.active != 0)'
          : `WHEN ${rows.map((row) => `${row}.active != 0`).join(' OR ')}`
      db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS window_read_generation_${operation}
        AFTER ${operation} ON main.derived_generation ${changed}
        BEGIN
          UPDATE window_read_revision SET revision = revision + 1 WHERE id IN (-1, -3, -6);
          ${touch(rows.map((row) => `${row}.session_id`))}
          ${rows
            .map(
              (row) => `INSERT INTO window_read_fold_owners(session, revision)
            VALUES (${row}.session_id, (SELECT revision FROM window_read_revision WHERE id = -1))
            ON CONFLICT(session) DO UPDATE SET revision = excluded.revision;`,
            )
            .join('\n')}
          UPDATE window_read_revision SET revision = revision + 1
            WHERE (id = 0 AND (${rows.map(candidate).join(' OR ')}))
               OR (${rows.map((row) => `session = ${row}.session_id`).join(' OR ')});
        END;`)
      // A fold row appended after every other fold row of its ledger is carried forward from the
      // kept fold, as the main thread's folds are; any other fold write is the whole fold's again.
      const rewritten =
        operation === 'INSERT'
          ? `WHERE EXISTS (SELECT 1 FROM main.events
              WHERE session_id = NEW.session_id AND generation = NEW.generation
                AND ordinal >= NEW.ordinal AND rowid <> NEW.rowid AND type IN (${FOLD_TYPE_LIST}))`
          : // An upsert from a SELECT needs a WHERE, or SQLite reads ON CONFLICT as a join.
            'WHERE true'
      db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS window_read_fold_${operation}
        AFTER ${operation} ON main.events
        WHEN ${rows.map((row) => `${row}.type IN (${FOLD_TYPE_LIST})`).join(' OR ')}
        BEGIN
          UPDATE window_read_revision SET revision = revision + 1 WHERE id = -1;
          ${rows
            .map(
              (row) => `INSERT INTO window_read_fold_owners(session, revision)
            SELECT ${row}.session_id, (SELECT revision FROM window_read_revision WHERE id = -1)
            ${rewritten}
            ON CONFLICT(session) DO UPDATE SET revision = excluded.revision;`,
            )
            .join('\n')}
        END;`)
    }
    metadataTriggers = []
    const tables = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table'
      AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL TABLE%'`,
      )
      .all() as { name: string }[]
    for (const { name } of tables) {
      // The fold checkpoint is the reader's own derived copy: writing it changes no answer.
      if (['events', 'derived_generation', 'raw_frame', 'window_fold_checkpoint'].includes(name))
        continue
      const columns = (db.prepare(`PRAGMA table_info(${quote(name)})`).all() as { name: string }[])
        .map((column) => column.name)
        .filter((column) => name !== 'provider_session' || column !== 'updated_at')
      for (const operation of operations) {
        const trigger = `window_read_meta_${name}_${operation}`
        metadataTriggers.push(trigger)
        const rows =
          operation === 'UPDATE' ? ['OLD', 'NEW'] : [operation === 'INSERT' ? 'NEW' : 'OLD']
        const changed =
          operation === 'UPDATE'
            ? `WHEN ${columns.map((column) => `OLD.${quote(column)} IS NOT NEW.${quote(column)}`).join(' OR ')}`
            : ''
        const read =
          operation === 'UPDATE'
            ? `WHERE ${PROVIDER_ROW_READ.map((column) => `OLD.${column} IS NOT NEW.${column}`).join(' OR ')}`
            : 'WHERE true'
        const owners =
          name !== 'provider_session' || operation === 'INSERT'
            ? ''
            : `
          UPDATE window_read_revision SET revision = revision + 1 WHERE id = -1;
          ${rows
            .map(
              (row) => `INSERT INTO window_read_fold_owners(session, revision)
            SELECT ${row}.id, (SELECT revision FROM window_read_revision WHERE id = -1)
            ${read}
            ON CONFLICT(session) DO UPDATE SET revision = excluded.revision;`,
            )
            .join('\n')}`
        db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS ${quote(trigger)} AFTER ${operation} ON main.${quote(name)} ${changed}
          BEGIN
            UPDATE window_read_revision SET revision = revision + 1 WHERE id IN (-3, -6);
            ${owners}
            ${touchedBy(name, rows)}
          END;`)
      }
    }
    mainSchema = db.pragma('main.schema_version', { simple: true }) as number
    installed = true
  }
  if (shared.suspended > 0) failedReinstall()
  else {
    try {
      install()
      shared.failed = false
    } catch {
      failedReinstall()
    }
  }
  // Prepared once the counter exists, so a writer whose first install failed can still sample.
  let statements:
    | {
        sample: Database.Statement
        add: Database.Statement
        remove: Database.Statement
        changed: Database.Statement
        touched: Database.Statement
      }
    | undefined
  const prepared = () =>
    (statements ??= {
      sample: db
        .prepare(
          `SELECT revision, total_changes() AS changes, data_version AS version,
      (SELECT revision FROM window_read_revision WHERE id = -1) AS folds,
      (SELECT revision FROM window_read_revision WHERE id = -2) AS reset,
      (SELECT revision FROM window_read_revision WHERE id = -3) AS complete,
      (SELECT revision FROM window_read_revision WHERE id = -4) AS touched,
      (SELECT revision FROM window_read_revision WHERE id = -5) AS untracked,
      (SELECT revision FROM window_read_revision WHERE id = -6) AS queue,
      recursive_triggers AS recursive,
      (SELECT count(*) FROM sqlite_temp_master WHERE type = 'trigger' AND name IN (${terms(allTriggers())})) AS triggers
    FROM temp.window_read_revision, pragma_data_version, pragma_recursive_triggers
    WHERE id = ?`,
        )
        .safeIntegers(true),
      add: db.prepare(`INSERT INTO temp.window_read_revision
    (id, kind, session, before_ordinal) VALUES (?, 'leads', ?, ?)`),
      remove: db.prepare('DELETE FROM temp.window_read_revision WHERE id = ?'),
      changed: db.prepare('SELECT session FROM temp.window_read_fold_owners WHERE revision > ?'),
      touched: db.prepare('SELECT session FROM temp.window_read_touched WHERE revision > ?'),
    })
  setWindowWriteFence(db, <T>(write: () => T): T => {
    if (shared.suspended > 0) return write()
    shared.suspended++
    try {
      for (const trigger of allTriggers()) db.exec(`DROP TRIGGER IF EXISTS temp.${quote(trigger)}`)
      return write()
    } finally {
      try {
        installed = false
        statements = undefined
        install()
        db.prepare('UPDATE temp.window_read_revision SET revision = revision + 1').run()
        shared.failed = false
      } catch {
        failedReinstall()
      }
      shared.suspended--
    }
  })
  const sampler: WindowWriterSampler = (query) => {
    try {
      if (shared.suspended > 0 || !db.open || db.inTransaction || !noRetainedCursor()) return null
      const schema = db.pragma('main.schema_version', { simple: true }) as number
      if (schema !== mainSchema) {
        for (const trigger of allTriggers())
          db.exec(`DROP TRIGGER IF EXISTS temp.${quote(trigger)}`)
        installed = false
        statements = undefined
        shared.owner = {}
        install()
        db.prepare('UPDATE temp.window_read_revision SET revision = revision + 1').run()
      }
      if (shared.failed) {
        try {
          installed = false
          install()
          db.prepare('UPDATE temp.window_read_revision SET revision = revision + 1').run()
          shared.failed = false
        } catch {
          failedReinstall()
          return null
        }
      }
      const { sample, add, remove } = prepared()
      let watcher = 0
      if (query.kind === 'leads') {
        const key = JSON.stringify([query.sessionId, query.before])
        const cached = kept.get(key)
        if (cached === undefined) {
          if (shared.sequence >= Number.MAX_SAFE_INTEGER) return null
          watcher = ++shared.sequence
          add.run(watcher, query.sessionId, query.before)
          kept.set(key, watcher)
          if (kept.size > 256) {
            const oldest = kept.entries().next().value
            if (oldest !== undefined) {
              remove.run(oldest[1])
              kept.delete(oldest[0])
            }
          }
        } else {
          watcher = cached
          kept.delete(key)
          kept.set(key, watcher)
        }
      }
      const row = sample.get(watcher) as
        | {
            revision?: unknown
            version?: unknown
            recursive?: unknown
            triggers?: unknown
            changes?: unknown
            folds?: unknown
            reset?: unknown
            complete?: unknown
            touched?: unknown
            untracked?: unknown
            queue?: unknown
          }
        | undefined
      // Recreated counters and triggers cannot validate a sample from before the schema change.
      const schemaVersion: unknown = db.pragma('temp.schema_version', { simple: true })
      const at = now()
      if (
        row === undefined ||
        row.recursive !== 1n ||
        row.triggers !== BigInt(allTriggers().length) ||
        typeof schemaVersion !== 'number' ||
        !Number.isSafeInteger(schemaVersion) ||
        schemaVersion < 0 ||
        !integer(row.revision) ||
        !integer(row.version) ||
        !integer(row.changes) ||
        !integer(row.folds) ||
        !integer(row.reset) ||
        !integer(row.complete) ||
        !Number.isFinite(at) ||
        !db.open ||
        db.inTransaction ||
        !noRetainedCursor()
      )
        return null
      return {
        writer: shared.owner,
        watcher,
        revision:
          query.kind === 'leads'
            ? row.revision
            : query.kind === 'routes' ||
                query.kind === 'listing' ||
                query.kind === 'publication' ||
                query.kind === 'incidents' ||
                query.kind === 'work-given' ||
                query.kind === 'files'
              ? row.complete
              : row.changes,
        dataVersion: row.version,
        schemaVersion: BigInt(schemaVersion),
        at,
        foldRevision: row.folds,
        foldReset: row.reset,
        ...(integer(row.touched) && integer(row.untracked)
          ? { touchedRevision: row.touched, untracked: row.untracked }
          : {}),
        ...(integer(row.queue) ? { queueRevision: row.queue } : {}),
      }
    } catch {
      return null
    }
  }
  sampler.touchedOwners = (before, current) => {
    if (
      sampler.changedOwners?.(before, current) === null ||
      before.untracked !== current.untracked ||
      before.touchedRevision === undefined ||
      current.touchedRevision === undefined
    )
      return null
    return (prepared().touched.all(before.touchedRevision) as { session: string }[]).map(
      (row) => row.session,
    )
  }
  sampler.changedOwners = (before, current) => {
    if (
      before.writer !== current.writer ||
      before.dataVersion !== current.dataVersion ||
      before.schemaVersion !== current.schemaVersion ||
      before.foldReset !== current.foldReset ||
      before.foldRevision === undefined ||
      current.foldRevision === undefined
    )
      return null
    return (prepared().changed.all(before.foldRevision) as { session: string }[]).map(
      (row) => row.session,
    )
  }
  return sampler
}
