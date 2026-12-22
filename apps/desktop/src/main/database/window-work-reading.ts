import type { AppDatabase } from '../db/connection'
import type { SessionStore, WindowOpenWork } from '../db/session-store'
import { rowsUnreadOnce, type RowsUnread } from '../../shared/rows-unread'
import type { PieceRow, StateWork } from '../../shared/task-contracts'
import type { LedgerWalk, RaisedQuestion, WorkInHand } from '../../shared/question-contracts'
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import { openWorkOf } from '../../shared/piece-called'
import { identityOfConversation } from '../../shared/conversation-address'
import type { ConversationIdentity } from '../../shared/conversation-title'
import type { SkipNote } from '../../shared/rows-unread'
import { WindowReadUnavailable } from './window-reads'
type SkippedRow = Parameters<SkipNote>[0]

type StateWait = StateWork & Pick<PieceRow, 'statusLine'>
type QueueStall = Pick<
  PieceRow,
  | 'piece'
  | 'label'
  | 'title'
  | 'owner'
  | 'giver'
  | 'state'
  | 'stalledBecause'
  | 'stalledBy'
  | 'stalledAt'
>
type Name = ReturnType<SessionStore['workThatNames']>
type StateQuestion = Pick<RaisedQuestion, 'piece' | 'raisedBy'>
export interface WindowFact<T> {
  readonly value: T
  readonly skipped: readonly (readonly [string, readonly SkippedRow[]])[]
}
export interface WindowWorkReading {
  readonly owners: readonly {
    readonly id: string
    readonly rootless: boolean
    readonly openWork: WindowFact<readonly WorkInHand[]>
    readonly given: WindowFact<readonly StateWork[]>
    readonly naming: WindowFact<{
      readonly named: Name
      readonly namingTaskStatus?: string
      readonly waitingOnPurpose: StateWait | null
      /** Its address and saved title, as its header reads them; read for the listing only. */
      readonly called?: ListedCalled | null
    }>
  }[]
  readonly namesUnder: readonly (readonly [string, string, WindowFact<Name>])[]
  readonly raised: readonly (readonly [
    string,
    WindowFact<readonly (readonly [string, StateQuestion])[]>,
  ])[]
  readonly queue?: {
    readonly stalls: WindowFact<LedgerWalk<QueueStall>>
    readonly stops: WindowFact<LedgerWalk<QueueStall>>
    readonly instructions: WindowFact<ReturnType<SessionStore['instructionAsksWaiting']>>
    readonly servers: WindowFact<ReturnType<SessionStore['mcpServerRequestsWaiting']>>
  }
  readonly instructionAskers: WindowFact<readonly string[]>
  readonly routedTo: ReturnType<SessionStore['whoRoutedToWhom']>
}

/** Canonical represented-chain selection, preserving counted reads even for closed work. */
export function openGivenWork<T extends StateWork>(
  ids: readonly string[],
  read: (id: string) => readonly T[],
): T[] {
  return ids
    .flatMap((id) => read(id))
    .filter((one) => TASK_IS_OPEN[one.state])
    .sort((a, b) => a.givenAt - b.givenAt)
}

export function routedAskersByParent(
  pairs: readonly { asker: string; parent: string }[],
): Map<string, Set<string>> {
  const grouped = new Map<string, Set<string>>()
  for (const { asker, parent } of pairs) {
    let askers = grouped.get(parent)
    if (askers === undefined) grouped.set(parent, (askers = new Set()))
    askers.add(asker)
  }
  return grouped
}

export function readWindowFact<T>(fact: WindowFact<T>, unread?: RowsUnread): T {
  for (const [id, rows] of fact.skipped) for (const row of rows) unread?.in(id)(row)
  return fact.value
}

const BRIEF_UNREADABLE: PropertyDescriptor = {
  enumerable: false,
  get: () => {
    throw new WindowReadUnavailable()
  },
}

/**
 * A window answer's rows without their brief text: reading it falls back like any omitted fact.
 * Main keeps the rows it is answered with and hands them back into later answers, so the brief is
 * hidden on a shallow copy of each row, never on the kept row. One reader serves every row, so the
 * copies share one shape.
 */
export function withoutBrief<T extends object>(
  rows: readonly T[],
): (T & { readonly brief: never })[] {
  return rows.map(
    (row) => Object.defineProperty({ ...row }, 'brief', BRIEF_UNREADABLE) as T & { brief: never },
  )
}

export function skippedRowCollector(): {
  skipped: Map<string, Set<SkippedRow>>
  unread: RowsUnread
} {
  const skipped = new Map<string, Set<SkippedRow>>()
  const counts = rowsUnreadOnce()
  const unread: RowsUnread = {
    in: (id) => (ordinal) => {
      let rows = skipped.get(id)
      if (rows === undefined) skipped.set(id, (rows = new Set()))
      rows.add(ordinal)
      counts.in(id)(ordinal)
    },
    get count() {
      return counts.count
    },
    get ledgersSkipped() {
      return counts.ledgersSkipped
    },
  }
  return { skipped, unread }
}

export function counted<T>(read: (unread: RowsUnread) => T): WindowFact<T> {
  const { skipped, unread } = skippedRowCollector()
  return { value: read(unread), skipped: [...skipped].map(([id, rows]) => [id, [...rows]]) }
}

/** An identity as the listing reading carries it: keyed by its conversation, author only if any. */
type ListedCalled = Pick<ConversationIdentity, 'address' | 'title' | 'profileFallback'> & {
  readonly author?: ConversationIdentity['author']
}

function listedCalled(identity: ConversationIdentity | null): ListedCalled | null {
  if (identity === null) return null
  return {
    address: identity.address,
    title: identity.title,
    ...(identity.author === null ? {} : { author: identity.author }),
    ...(identity.profileFallback ? { profileFallback: identity.profileFallback } : {}),
  }
}

export interface WindowPieces {
  readonly open: readonly PieceRow[]
  readonly skipped: WindowFact<unknown>['skipped']
  readonly owner: Omit<WindowWorkReading['owners'][number], 'given'>
}

/** Project a canonical fold while it is at hand; only open pieces keep their full rows. */
export function projectWindowPieces(
  store: SessionStore,
  id: string,
  folded: WindowFact<readonly PieceRow[]>,
  listingOnly = false,
): WindowPieces {
  const root = store.rootOf(id)
  const open = folded.value.filter((piece) => TASK_IS_OPEN[piece.state])
  const { named, namingTaskStatus, waitingOnPurpose } = store.workThatNamesAndItsWait(
    id,
    undefined,
    folded.value,
    listingOnly,
  )
  const fact = <T>(value: T): WindowFact<T> => ({ value, skipped: folded.skipped })
  const rootless = store.serviceBorn(id)
  return {
    open,
    skipped: folded.skipped,
    owner: {
      id,
      rootless,
      openWork: fact([...(root === null ? [] : [{ label: root.label }]), ...openWorkOf(open)]),
      naming: fact({
        named,
        ...(namingTaskStatus === undefined || folded.skipped.length !== 0
          ? {}
          : { namingTaskStatus }),
        waitingOnPurpose:
          waitingOnPurpose === null
            ? null
            : {
                ...stateWork(waitingOnPurpose),
                statusLine: waitingOnPurpose.statusLine,
              },
        ...(listingOnly
          ? { called: listedCalled(identityOfConversation(store, id, rootless)) }
          : {}),
      }),
    },
  }
}

export function stateWork({
  piece,
  parent,
  owner,
  state,
  givenAt,
  label,
  stalledAt,
}: PieceRow): StateWork {
  return { piece, parent, owner, state, givenAt, label, stalledAt }
}

/**
 * Kept by the worker while each table's stamp (row count, newest rowid, that row's id) is
 * unchanged. Relies on work rows and request_routed event rows not being updated in place.
 * A cold read forgets these.
 */
export interface WholeTableReadings {
  work?: {
    readonly stamp: string
    readonly edges: readonly { giver: string; owner: string }[]
    readonly pairs: readonly { piece: string; owner: string }[]
  }
  routed?: {
    readonly stamp: string
    readonly routedTo: ReturnType<SessionStore['whoRoutedToWhom']>
    readonly askers: readonly string[]
  }
  /** The ledgers that belong to no conversation row, found once. */
  orphans?: readonly string[]
}

function stampOf(db: AppDatabase, rows: string, newest: string): string {
  const { n, top } = db.prepare(`SELECT count(*) AS n, max(rowid) AS top FROM ${rows}`).get() as {
    n: number
    top: number | null
  }
  const id = top === null ? '' : (db.prepare(newest).get(top) as { id: string } | undefined)?.id
  return `${n}:${top ?? ''}:${id ?? ''}`
}

function keptWork(
  db: AppDatabase,
  kept: WholeTableReadings,
): NonNullable<WholeTableReadings['work']> {
  const stamp = stampOf(db, 'work', 'SELECT id FROM work WHERE rowid = ?')
  if (kept.work?.stamp === stamp) return kept.work
  const edges = db
    .prepare(
      `SELECT DISTINCT given_by_session_id AS giver, owner_session_id AS owner
      FROM work WHERE given_by_session_id IS NOT NULL`,
    )
    .all() as { giver: string; owner: string }[]
  const pairs = db
    .prepare(
      `WITH RECURSIVE below(piece, owner) AS (
    SELECT w.id, w.owner_session_id FROM work w
      WHERE NOT EXISTS (SELECT 1 FROM work root
        WHERE root.owner_session_id = w.owner_session_id AND root.parent_id IS NULL)
    UNION SELECT child.id, below.owner FROM work child JOIN below ON child.parent_id = below.piece
  ) SELECT DISTINCT piece, owner FROM below`,
    )
    .all() as { piece: string; owner: string }[]
  return (kept.work = { stamp, edges, pairs })
}

/** Who routed to whom, and every conversation holding a routing, kept while no routing moved. */
export function keptRouted(
  db: AppDatabase,
  store: SessionStore,
  kept: WholeTableReadings,
): NonNullable<WholeTableReadings['routed']> {
  const stamp = stampOf(
    db,
    "events WHERE type = 'request_routed'",
    'SELECT id FROM events WHERE rowid = ?',
  )
  if (kept.routed?.stamp === stamp) return kept.routed
  const askers = (
    db
      .prepare("SELECT DISTINCT session_id AS id FROM events WHERE type = 'request_routed'")
      .all() as { id: string }[]
  ).map(({ id }) => id)
  return (kept.routed = { stamp, routedTo: store.whoRoutedToWhom(), askers })
}

export function readWindowWork(
  db: AppDatabase,
  store: SessionStore,
  listingOnly = false,
  projected: { get(id: string): WindowPieces | undefined } = new Map(),
  kept: WholeTableReadings = {},
  previousRaised?: ReadonlyMap<string, WindowWorkReading['raised'][number]>,
): WindowWorkReading {
  // A ledger with no conversation row cannot appear while the app runs, because every writer has
  // foreign keys on, so those are looked for once, one index step for each ledger, and kept with the
  // other whole-table readings until a cold read forgets them. Every other id is asked for each time.
  kept.orphans ??= (
    db
      .prepare(
        `WITH RECURSIVE ledger(id) AS (
      SELECT (SELECT min(session_id) FROM events)
      UNION ALL SELECT (SELECT min(session_id) FROM events WHERE session_id > ledger.id)
        FROM ledger WHERE ledger.id IS NOT NULL
    )
    SELECT id FROM ledger WHERE id IS NOT NULL AND id NOT IN (SELECT id FROM provider_session)
    ORDER BY id`,
      )
      .all() as { id: string }[]
  ).map(({ id }) => id)
  const known = db
    .prepare(
      `SELECT id FROM provider_session
    UNION SELECT owner_session_id AS id FROM work
    UNION SELECT given_by_session_id AS id FROM work WHERE given_by_session_id IS NOT NULL`,
    )
    .all() as { id: string }[]
  const ids =
    kept.orphans.length === 0
      ? known
      : [...new Set([...known.map(({ id }) => id), ...kept.orphans])].sort().map((id) => ({ id }))
  const readings = new Map(
    ids.map(({ id }) => [
      id,
      projected.get(id) ??
        projectWindowPieces(
          store,
          id,
          counted((unread) => store.piecesOwnedBy(id, unread)),
          listingOnly,
        ),
    ]),
  )
  const givenTo = new Map<string, string[]>()
  const { edges, pairs } = keptWork(db, kept)
  for (const { giver, owner } of edges) {
    let holders = givenTo.get(giver)
    if (holders === undefined) givenTo.set(giver, (holders = []))
    holders.push(owner)
  }
  const forward = (reading: WindowPieces, unread?: RowsUnread): void => {
    for (const [owner, skipped] of reading.skipped)
      for (const ordinal of skipped) unread?.in(owner)(ordinal)
  }
  const work: WindowOpenWork = {
    // The ids are plain text, so this is the order the work table's owner index gives them in.
    ownersOfGivenWork: [...new Set(edges.map(({ owner }) => owner))].sort(),
    ownedBy: (owner, noteSkip) => {
      const reading = readings.get(owner)!
      for (const [, skipped] of reading.skipped) for (const ordinal of skipped) noteSkip?.(ordinal)
      return reading.open
    },
    givenBy: (giver, unread) =>
      (givenTo.get(giver) ?? [])
        .flatMap((owner) => {
          const reading = readings.get(owner)!
          forward(reading, unread)
          return reading.open.filter((piece) => piece.giver === giver)
        })
        .sort((left, right) => left.givenAt - right.givenAt || (left.piece < right.piece ? -1 : 1)),
  }
  const owners = ids.map(({ id }) => ({
    ...readings.get(id)!.owner,
    given: counted((unread) => work.givenBy(id, unread).map(stateWork)),
  }))
  const namesUnder = pairs.map(
    ({ piece, owner }) =>
      [owner, piece, counted((unread) => store.workThatNamesUnder(owner, piece, unread))] as const,
  )
  const raised = ids.map(
    ({ id }) =>
      previousRaised?.get(id) ??
      ([id, counted((unread) => [...store.questionStatesIn(id, unread)])] as const),
  )
  const stalled = (walk: LedgerWalk<PieceRow>): LedgerWalk<QueueStall> => ({
    ...walk,
    rows: walk.rows.map(
      ({ piece, label, title, owner, giver, state, stalledBecause, stalledBy, stalledAt }) => ({
        piece,
        label,
        title,
        owner,
        giver,
        state,
        stalledBecause,
        stalledBy,
        stalledAt,
      }),
    ),
  })
  const endedOwners = new Set(
    db.inTransaction
      ? owners
          .filter(({ openWork, naming }) => {
            const ended = naming.value.named?.ended
            return (
              (ended === 'answered' || ended === 'withdrawn' || ended === 'closed') &&
              naming.skipped.length === 0 &&
              openWork.skipped.length === 0 &&
              openWork.value.length === 0
            )
          })
          .map(({ id }) => id)
      : [],
  )
  const noOpenPieces = (id: string): boolean => endedOwners.has(id)
  let queue: WindowWorkReading['queue']
  try {
    queue = listingOnly
      ? undefined
      : {
          stalls: counted((unread) =>
            stalled(store.stalledWorkNobodyWasToldAbout(unread, noOpenPieces, work)),
          ),
          stops: counted((unread) =>
            stalled(store.stalledWorkItsGiverWasToldAbout(unread, noOpenPieces, work)),
          ),
          instructions: counted((unread) => store.instructionAsksWaiting(unread)),
          servers: counted((unread) => store.mcpServerRequestsWaiting(unread)),
        }
  } finally {
    // endedOwners is valid only for the stalls and stops walks of this read; cleared so nothing
    // that kept `noOpenPieces` can use it afterwards.
    endedOwners.clear()
  }
  const instructionAskers =
    queue === undefined
      ? counted((unread) =>
          store.instructionAskersAmong(
            ids.map(({ id }) => id),
            unread,
          ),
        )
      : { ...queue.instructions, value: queue.instructions.value.map((one) => one.conversation) }
  return {
    owners,
    namesUnder,
    raised,
    queue,
    instructionAskers,
    routedTo: keptRouted(db, store, kept).routedTo,
  }
}
