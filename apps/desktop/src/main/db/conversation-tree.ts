import type { AppDatabase } from './connection'
import { committedChangesOf, type CommittedChanges } from '../database/committed-changes'
import { PIECE_EVENT_TYPES } from '../../shared/tasks'
import { FOLD_EVENT_TYPES } from './fold-index'

/** Every conversation in `root`'s tree: `root` first, each before the ones it started. */
export function conversationTree(db: AppDatabase, root: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE tree(id, depth) AS (
         SELECT id, 0 FROM provider_session WHERE id = ?
         UNION ALL
         SELECT child.id, tree.depth + 1
           FROM provider_session AS child JOIN tree ON child.parent_session_id = tree.id
       )
       SELECT id FROM tree ORDER BY depth, id`,
    )
    .all(root) as { id: string }[]
  return rows.map(({ id }) => id)
}

/**
 * Pieces owned outside `tree` below the tree's work, at any depth, deepest first.
 */
export function piecesHeldOutsideBelow(db: AppDatabase, tree: readonly string[]): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE tree(id) AS (SELECT value FROM json_each(?)),
       below(id, owner, depth) AS (
         SELECT child.id, child.owner_session_id, 1 FROM work AS child
           JOIN work AS mine ON child.parent_id = mine.id
          WHERE mine.owner_session_id IN (SELECT id FROM tree)
         UNION ALL
         SELECT child.id, child.owner_session_id, below.depth + 1 FROM work AS child
           JOIN below ON child.parent_id = below.id
       )
       SELECT id, max(depth) AS depth FROM below
        WHERE owner NOT IN (SELECT id FROM tree)
        GROUP BY id ORDER BY depth DESC, id`,
    )
    .all(JSON.stringify(tree)) as { id: string }[]
  return rows.map(({ id }) => id)
}

/** A file kept for a piece, as `resources/<sha256>/<name>` names it. */
interface KeptFileName {
  readonly sha256: string
  readonly name: string
}

export interface TreeDeleted {
  /** Files kept for its pieces that no remaining piece named at the commit: their bytes may go too. */
  readonly filesNoOneNames: readonly KeptFileName[]
  /**
   * Whether still no piece names `file`. A keep after the commit can name the same bytes again, so
   * this is asked once more in the same synchronous step that removes them.
   */
  noOneNames(file: KeptFileName): boolean
}

/**
 * Moves a file of `pieces` onto a piece of a conversation outside `gone` that received it, so the
 * file outlives the deleted pieces. Receivers come from the senders' message_sent `to`,
 * request_routed `parent` and relayedFrom fields; one that owns no piece keeps nothing.
 */
function keepWithWhoWasSentThem(
  db: AppDatabase,
  senders: string,
  pieces: string,
  gone: string,
  committed: CommittedChanges,
): void {
  const unsent = new Set(
    (
      db
        .prepare(`SELECT id FROM work_resource WHERE work_id IN (SELECT value FROM json_each(?))`)
        .all(pieces) as { id: string }[]
    ).map(({ id }) => id),
  )
  if (unsent.size === 0) return
  const others = db
    .prepare(
      `WITH tree(id) AS (SELECT value FROM json_each(?)),
       others(id) AS (
         SELECT json_extract(payload, '$.to') FROM events
          WHERE session_id IN (SELECT id FROM tree) AND type = 'message_sent' AND json_valid(payload)
         UNION
         SELECT json_extract(payload, '$.parent') FROM events
          WHERE session_id IN (SELECT id FROM tree) AND type = 'request_routed' AND json_valid(payload)
         UNION
         SELECT json_extract(payload, '$.relayedFrom') FROM events
          WHERE session_id IN (SELECT id FROM tree) AND type IN ('user_turn', 'message_queued')
            AND json_valid(payload)
       )
       SELECT others.id AS id FROM others
        WHERE others.id NOT IN (SELECT value FROM json_each(?))
          AND others.id IN (SELECT id FROM provider_session)
        ORDER BY others.id`,
    )
    .all(senders, gone) as { id: string }[]
  const received = db.prepare(
    `SELECT payload FROM events
      WHERE session_id = ? AND type IN ('user_turn', 'message_queued')
        AND instr(payload, 'res_') > 0`,
  )
  const pieceOf = db.prepare(
    `SELECT id FROM work WHERE owner_session_id = ? ORDER BY parent_id IS NOT NULL, rowid LIMIT 1`,
  )
  const move = db.prepare(
    `UPDATE work_resource SET work_id = ?, role = 'input', added_by_session_id = ? WHERE id = ?`,
  )
  for (const { id: receiver } of others) {
    const piece = pieceOf.get(receiver) as { id: string } | undefined
    if (piece === undefined) continue
    // A write cannot run while the rows are being read, so the moves wait for the end of them.
    const sent: string[] = []
    for (const row of received.iterate(receiver) as IterableIterator<{ payload: string }>) {
      for (const [resource] of row.payload.matchAll(/res_[0-9a-f]{32}/g)) {
        if (unsent.delete(resource)) sent.push(resource)
      }
    }
    for (const resource of sent) {
      move.run(piece.id, receiver, resource)
      committed.kept(piece.id, resource)
    }
    if (unsent.size === 0) return
  }
}

/**
 * Hands each file the tree's pieces, and the pieces held outside it below them, sent to a conversation
 * outside the tree over to a piece of that conversation, and returns those pieces. It reads the tree's
 * messages, routed requests and turns, and the receivers' turns.
 */
function handFilesToReceivers(
  db: AppDatabase,
  tree: readonly string[],
  committed: CommittedChanges,
): { readonly own: string[]; readonly outside: string[] } {
  const ids = JSON.stringify(tree)
  // The tree's own pieces, and those held outside it below them, which go with them; a file
  // either's holder sent on stays with whoever was sent it.
  const own = (
    db
      .prepare(`SELECT id FROM work WHERE owner_session_id IN (SELECT value FROM json_each(?))`)
      .all(ids) as { id: string }[]
  ).map(({ id }) => id)
  const outside = piecesHeldOutsideBelow(db, tree)
  const holders = (
    db
      .prepare(
        `SELECT DISTINCT owner_session_id AS id FROM work WHERE id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(outside)) as { id: string }[]
  ).map(({ id }) => id)
  keepWithWhoWasSentThem(db, ids, JSON.stringify(own), ids, committed)
  keepWithWhoWasSentThem(db, JSON.stringify(holders), JSON.stringify(outside), ids, committed)
  return { own, outside }
}

/**
 * The first step of a tree's delete, in a transaction of its own: a file sent to a conversation
 * outside the tree moves to that conversation's piece, so the rows that say who was sent it can go
 * before the delete's last transaction. A file nobody was sent stays with the tree's piece and goes
 * with it. Done again it moves nothing, and it can run on a tree whose delete stopped part way.
 */
export function handFilesOver(db: AppDatabase, tree: readonly string[]): void {
  const committed = committedChangesOf(db)
  db.transaction(() => {
    handFilesToReceivers(db, tree, committed)
  }).immediate()
}

export function deleteTheTree(db: AppDatabase, tree: readonly string[]): TreeDeleted {
  const ids = JSON.stringify(tree)
  const committed = committedChangesOf(db)
  const named = db.prepare(`SELECT 1 FROM work_resource WHERE sha256 = ? AND name = ? LIMIT 1`)
  const noOneNames = ({ sha256, name }: KeptFileName): boolean =>
    named.get(sha256, name) === undefined
  const run = db.transaction((): TreeDeleted => {
    for (const id of tree) committed.whole(id, 'deleted')
    const { own, outside } = handFilesToReceivers(db, tree, committed)
    const pieces = JSON.stringify([...own, ...outside])
    const kept = db
      .prepare(
        `SELECT DISTINCT sha256, name FROM work_resource
          WHERE work_id IN (SELECT value FROM json_each(?))`,
      )
      .all(pieces) as KeptFileName[]
    db.prepare(`DELETE FROM work_resource WHERE work_id IN (SELECT value FROM json_each(?))`).run(
      pieces,
    )
    // A file the tree added to outside work stays with it, as its holder's, as a sent file does.
    const addedOutside = db
      .prepare(
        `UPDATE work_resource
            SET added_by_session_id =
              (SELECT owner_session_id FROM work WHERE work.id = work_resource.work_id)
          WHERE added_by_session_id IN (SELECT value FROM json_each(?))
          RETURNING id, work_id AS piece`,
      )
      .all(ids) as { id: string; piece: string }[]
    for (const { id, piece } of addedOutside) committed.kept(piece, id)
    const leaves = db.prepare(
      `DELETE FROM work
        WHERE id IN (SELECT value FROM json_each(?))
          AND NOT EXISTS (SELECT 1 FROM work AS below WHERE below.parent_id = work.id)`,
    )
    while (leaves.run(pieces).changes > 0) {
      // A piece cannot go while one is below it, so each round removes the leaves.
    }
    db.prepare(
      `DELETE FROM starred_conversation
        WHERE library_id IN (SELECT id FROM provider_session WHERE id IN (SELECT value FROM json_each(?)))`,
    ).run(ids)
    const conversation = db.prepare(`DELETE FROM provider_session WHERE id = ?`)
    for (const id of [...tree].reverse()) conversation.run(id)
    return { filesNoOneNames: kept.filter(noOneNames), noOneNames }
  })
  return run.immediate()
}

/**
 * The rows the first stretch of the removal leaves: a conversation's folds (what it holds, and what
 * it is waiting on) and its sent messages, which the window shows; the second stretch takes them
 * too, unless the delete still reads them.
 */
const READ_BY_THE_DELETE = [...FOLD_EVENT_TYPES, 'message_sent']
const ROWS_PER_BATCH = 300
const PIECE_TYPES = PIECE_EVENT_TYPES.map((type) => `'${type}'`).join(', ')

/**
 * Which conversations of `tree` hold a piece a conversation outside it gave, by the rows the pieces
 * fold gives a piece its giver from: a `work_given` row naming a giver outside the tree. A
 * conversation that was given work at any time counts, so more are named than hold work now.
 */
function holdersOfWorkGivenFromOutside(
  db: AppDatabase,
  tree: readonly string[],
  conversation?: string,
): Set<string> {
  const rows = db
    .prepare(
      `SELECT DISTINCT session_id AS id FROM events
        WHERE session_id IN (SELECT value FROM json_each(@tree))
          ${conversation === undefined ? '' : 'AND session_id = @conversation'}
          AND type IN (${PIECE_TYPES}) AND type = 'work_given' AND json_valid(payload)
          AND json_extract(payload, '$.givenBy') IS NOT NULL
          AND json_extract(payload, '$.givenBy') NOT IN (SELECT value FROM json_each(@tree))`,
    )
    .all({ tree: JSON.stringify(tree), ...(conversation === undefined ? {} : { conversation }) })
  return new Set((rows as { id: string }[]).map(({ id }) => id))
}

/** The conversations of `tree` that may hold a piece a conversation outside it gave, in the tree's order. */
export function ownersOfWorkGivenFromOutside(db: AppDatabase, tree: readonly string[]): string[] {
  const holders = holdersOfWorkGivenFromOutside(db, tree)
  return tree.filter((id) => holders.has(id))
}

/** The stretches of a tree's removal before its one transaction, in the order they run. */
export type RemovalStage = 'what-the-window-does-not-show' | 'the-rest'

/**
 * Removes up to {@link ROWS_PER_BATCH} of a conversation's rows that its tree's delete does not
 * read, so the delete's one transaction holds main only for the rest. Returns how many went.
 *
 * The first stage removes what the window does not show, the second the rest of what the delete
 * does not read. It reads a conversation's folds only to find the work it holds for a giver outside
 * the tree; the files sent on to a conversation outside it were handed over before the first batch
 * ({@link handFilesOver}), so no row of the tree is kept for them. The holder question is asked
 * again for each batch: a piece given while the rows go brings rows written after the ones removed,
 * and a conversation that holds one by then keeps what the first stage left.
 */
export function removeRowsBeforeTheDelete(
  db: AppDatabase,
  conversation: string,
  tree: readonly string[],
  stage: RemovalStage,
): number {
  const kept =
    stage === 'what-the-window-does-not-show' ||
    holdersOfWorkGivenFromOutside(db, tree, conversation).size > 0
      ? READ_BY_THE_DELETE
      : []
  // Oldest first: a delete stopped part way then leaves the end of a ledger, where nothing is left
  // that an ending in the removed part would have closed.
  const remove = db.prepare(`DELETE FROM events WHERE rowid IN (
      SELECT rowid FROM events
       WHERE session_id = ?${kept.length === 0 ? '' : ` AND type NOT IN (${kept.map((type) => `'${type}'`).join(', ')})`}
       ORDER BY rowid LIMIT ${ROWS_PER_BATCH})`)
  return committedChangesOf(db).wholeStatement(
    conversation,
    'trimmed',
    () => remove.run(conversation).changes,
  )
}

/** One of a conversation's provider sessions, and the folder it ran in. */
export interface ProviderSessionOf {
  readonly sessionId: string
  readonly cwd: string
}

export function providerSessionsOf(db: AppDatabase, conversation: string): ProviderSessionOf[] {
  const row = db
    .prepare(`SELECT external_ref, launched_as, cwd FROM provider_session WHERE id = ?`)
    .get(conversation) as
    { external_ref: string | null; launched_as: string | null; cwd: string } | undefined
  if (row === undefined) return []
  const found = new Map<string, string>()
  const add = (sessionId: unknown, cwd: unknown): void => {
    if (typeof sessionId !== 'string' || sessionId === '' || found.has(sessionId)) return
    found.set(sessionId, typeof cwd === 'string' && cwd !== '' ? cwd : row.cwd)
  }
  if (row.external_ref !== null) {
    try {
      const ref = JSON.parse(row.external_ref) as { sessionId?: unknown; cwd?: unknown }
      add(ref.sessionId, ref.cwd)
    } catch {
      // A row whose reference is not JSON names no session by it.
    }
  }
  add(row.launched_as, row.cwd)
  const lives = db
    .prepare(
      `SELECT json_extract(payload, '$.ref.sessionId') AS id, json_extract(payload, '$.ref.cwd') AS cwd
         FROM events
        WHERE session_id = ? AND type IN ('session', 'conversation_reset') AND json_valid(payload)`,
    )
    .all(conversation) as { id: unknown; cwd: unknown }[]
  for (const { id, cwd } of lives) add(id, cwd)
  const threads = db
    .prepare(
      `SELECT DISTINCT json_extract(payload, '$.agentId') AS id FROM events
        WHERE session_id = ? AND type = 'sub_agent' AND json_valid(payload)
          AND json_extract(payload, '$.idKind') = 'thread'`,
    )
    .all(conversation) as { id: unknown }[]
  for (const { id } of threads) add(id, row.cwd)
  return [...found].map(([sessionId, cwd]) => ({ sessionId, cwd }))
}
