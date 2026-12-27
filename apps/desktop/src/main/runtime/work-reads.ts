import {
  openGivenWork,
  sameWindowWriter,
  withoutBrief,
  type WindowFact,
  type WindowReadCache,
  type WindowReadQuery,
} from '../database'
import { workStateWord } from '../../shared/work-state-words'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { questionKey } from './question-rails'
import {
  TURN_BLOCK_WORDS,
  type AHelperInTheTurn,
  type AQuestionItHasOpen,
  type CurrentWorkInTheTurn,
  type ShownLately,
  type WhoWaitsOnIt,
} from './what-this-app-adds-to-a-turn'
import { TURN_HELPER_OWNERS, TURN_HELPER_PIECES } from './turn-block-changes'
import { boardPieces, ledgersSkippedOf, oncePerAnswer, readOrSkip } from '../db/session-store'
import { rowsUnreadOnce, THE_WHOLE_LEDGER } from '../../shared/rows-unread'
import type { SessionStore, WorkRow } from '../db/session-store'
import type { RowsUnread } from '../../shared/rows-unread'
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import { aPersonStoppedIt } from '../../shared/how-work-stopped'
import {
  composeWhatEachPieceIsWaitingOn,
  NOTHING_IT_WAITS_ON,
} from '../../shared/task-wait-vocabulary'
import type { PieceRow, WhatAConversationIsWaitingOn, StateWork } from '../../shared/task-contracts'
import { openQuestionsByWork, REQUEST_IS_OPEN, aPersonOwesAnAnswerIn } from '../../shared/questions'
import type { LedgerWalk, RoutedRequest } from '../../shared/question-contracts'
import type { Exchange, TaskRecordExchange } from '../../shared/last-exchange'
import type { RunningState } from '../../shared/runtime-ipc'
import type { LastReported, SpawnEdge, WhoCalledWhom, WorkEdge } from '../../shared/who-called-whom'
import type {
  PieceBoard,
  PieceRecord,
  RootOnTheBoard,
  TaskRecordPages,
  TaskRecordSelection,
  ItsLedger,
  StateLedger,
  WorkOutOf,
} from './work-records'

/** How long a send waits for the list of helpers in the turn block before it goes without it. */
const TURN_BLOCK_WAIT_MS = 2_000
const PAST = Symbol('the limit passed')
/** Ends a preparation whose send has gone on without it. It says nothing of any ledger. */
class TurnBlockLimitPassed extends Error {}

export type WaitReadForAnswer = (unread: RowsUnread) => (id: string) => WhatAConversationIsWaitingOn

interface WorkReadSources {
  readonly prepareWaits: (owners: readonly string[]) => Promise<WaitReadForAnswer>
  readonly currentStore: () => Pick<
    SessionStore,
    | 'turnBlockPiecesOwnedBy'
    | 'routedRequestsOf'
    | 'questionsRaisedIn'
    | 'rootOf'
    | 'turnBlockRootLines'
    | 'instructionAsksWaitingIn'
    | 'replyQuestionWithoutARequest'
    | 'piecesOwnedBy'
    | 'itsServerWasRemoved'
    | 'questionsRoutedTo'
    | 'lastEndedTurn'
    | 'lastAskToStop'
    | 'piecesGivenBy'
  >
  readonly checkCommitted: () => void
  readonly idsForTurnRead: (id: string) => readonly string[]
  readonly isPersonsConversation: (id: string) => boolean
  readonly waitForTurnRead: (
    unread: RowsUnread,
    ledger: (id: string) => ItsLedger,
    workOut: WorkOutOf,
  ) => (id: string) => WhatAConversationIsWaitingOn
  readonly queueForTurnRead: (
    row: PieceRow,
    bounded: {
      readonly pieces: readonly PieceRow[]
      readonly waits: (id: string) => WhatAConversationIsWaitingOn
    },
  ) => PieceRow
  readonly conversationLine: (id: string) => string
  readonly whatToCallTheConversation: (id: string) => string
  readonly store: Pick<
    SessionStore,
    | 'rootOf'
    | 'piecesOwnedBy'
    | 'piecesGivenBy'
    | 'rootLines'
    | 'rootDoneCondition'
    | 'childrenOf'
    | 'countChildrenAfter'
    | 'resourcesOf'
    | 'countResourcesAfter'
    | 'routedRequestsOf'
    | 'questionsRaisedIn'
    | 'workGivenOutBy'
    | 'parentOf'
    | 'spawnedBy'
    | 'workThisOneWasGiven'
    | 'firstTaskOf'
  >
  readonly oneWaitReadPerAnswer: (
    unread: RowsUnread,
  ) => (id: string) => WhatAConversationIsWaitingOn
  readonly theIdsItStandsFor: (sessionId: string) => readonly string[]
  readonly withItsPlaceInTheQueue: (row: PieceRow) => PieceRow
  readonly pieceNamed: (spelled: string) => WorkRow | null
  readonly ofOneIdentity: (one: string, other: string) => boolean
  readonly theExchangeShownWith: (piece: PieceRow) => Exchange
  readonly taskRecordExchange: (piece: PieceRow) => TaskRecordExchange
  readonly spawnEdge: (conversation: string) => SpawnEdge
  readonly runningStateOf: (sessionId: string) => RunningState
  readonly markedForAPerson: (edges: LedgerWalk<WorkEdge>) => LedgerWalk<WorkEdge>
  readonly lastReportedOf: (conversations: Iterable<string>) => Record<string, LastReported>
  /** Their open given work: read in the window worker when there is one, else here at once. */
  readonly openWorkGivenBy: (
    givers: readonly string[],
  ) => readonly PieceRow[] | Promise<readonly PieceRow[]>
}

export class WorkReads {
  constructor(private readonly sources: WorkReadSources) {}

  /**
   * One conversation's board: its root, the pieces it holds, and the pieces given by it and by
   * those it stands for. Takes a session id, not a Caller: a board shows only its own work.
   */
  pieceBoard(
    sessionId: string,
    given?: (unread: RowsUnread) => readonly PieceRow[],
    prepareWaits: WaitReadForAnswer = this.sources.oneWaitReadPerAnswer,
  ): PieceBoard {
    // Both halves share one wait memo and one unread tally, so a shared owner's ledgers are read
    // once.
    const unread = rowsUnreadOnce()
    const waiting = prepareWaits(unread)
    const { root, hold, gave } = boardPieces(
      this.sources.store,
      sessionId,
      unread,
      () => this.sources.theIdsItStandsFor(sessionId),
      (pieces) => composeWhatEachPieceIsWaitingOn(pieces, waiting),
      given,
    )
    const queued = gave.map((row) => this.sources.withItsPlaceInTheQueue(row))
    // rowsUnread is read after both halves, since the wait reads add to it.
    return {
      root: root === null ? null : this.rootOnTheBoard(root),
      hold,
      gave: queued,
      rowsUnread: unread.count,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  private rootOnTheBoard(root: WorkRow): RootOnTheBoard {
    const lines = this.sources.store.rootLines(root.piece)
    return {
      piece: root.piece,
      label: root.label,
      owner: root.owner,
      title: lines.title,
      definitionOfDone: this.sources.store.rootDoneCondition(root.piece),
      statusLine: lines.statusLine,
    }
  }

  /**
   * Readable by name whoever holds or gave it. A root's record has no state,
   * questions or exchange of its own.
   */
  async pieceRecordForRead(
    _sessionId: string,
    spelled: string,
    selection?: TaskRecordSelection,
  ): Promise<PieceRecord> {
    const row = this.sources.pieceNamed(spelled)
    if (row === null) return { is: 'no-piece-by-that-name' }
    const children = this.selectedChildren(row.piece, selection)
    const waits = await this.sources.prepareWaits([
      ...(row.parent === null ? [] : [row.owner]),
      ...children.map((child) => child.owner),
    ])
    return this.recordFromRows(row, children, selection, waits)
  }

  pieceRecord(
    _sessionId: string,
    spelled: string,
    selection?: TaskRecordSelection,
    prepareWaits: WaitReadForAnswer = this.sources.oneWaitReadPerAnswer,
  ): PieceRecord {
    const row = this.sources.pieceNamed(spelled)
    if (row === null) return { is: 'no-piece-by-that-name' }
    return this.recordFromRows(
      row,
      this.selectedChildren(row.piece, selection),
      selection,
      prepareWaits,
    )
  }

  private selectedChildren(piece: string, selection?: TaskRecordSelection): readonly WorkRow[] {
    return selection === undefined
      ? this.sources.store.childrenOf(piece)
      : selection.children === undefined
        ? []
        : this.sources.store.childrenOf(piece, selection.children, selection.limit)
  }

  private recordFromRows(
    row: WorkRow,
    childRows: readonly WorkRow[],
    selection: TaskRecordSelection | undefined,
    prepareWaits: WaitReadForAnswer,
  ): PieceRecord {
    const unread = rowsUnreadOnce()
    const waiting = prepareWaits(unread)
    const { store } = this.sources
    const children = this.foldChildren(childRows, waiting, unread)
    const resources =
      selection === undefined
        ? store.resourcesOf(row.piece)
        : selection.files === undefined
          ? []
          : store.resourcesOf(row.piece, selection.files, selection.limit)
    const lastResource = resources.at(-1)
    const pages: TaskRecordPages | undefined =
      selection === undefined
        ? undefined
        : {
            ...(selection.children === undefined
              ? {}
              : {
                  children: {
                    remaining:
                      store.countChildrenAfter(row.piece, selection.children) - childRows.length,
                    through: childRows.at(-1)?.number ?? null,
                  },
                }),
            ...(selection.files === undefined
              ? {}
              : {
                  files: {
                    remaining:
                      store.countResourcesAfter(row.piece, selection.files) - resources.length,
                    through:
                      lastResource === undefined
                        ? null
                        : { createdAt: lastResource.createdAt, resource: lastResource.resource },
                  },
                }),
          }
    if (row.parent === null) {
      return {
        is: 'a-root',
        root: this.rootOnTheBoard(row),
        children,
        resources,
        ...(pages === undefined ? {} : { pages }),
        rowsUnread: unread.count,
        ...ledgersSkippedOf(unread.ledgersSkipped),
      }
    }
    const folded = composeWhatEachPieceIsWaitingOn(
      this.sources.store.piecesOwnedBy(row.owner, unread),
      waiting,
    ).find((one) => one.piece === row.piece)
    // A row its owner's ledger does not fold (a torn work_given, counted in unread) reads as no
    // piece by that name.
    if (folded === undefined) return { is: 'no-piece-by-that-name' }
    const byWork = openQuestionsByWork(
      this.sources.store.routedRequestsOf(row.owner, unread),
      this.sources.store.questionsRaisedIn(row.owner, unread),
    )
    return {
      is: 'a-piece',
      piece: folded,
      lastExchange:
        selection === undefined
          ? this.sources.theExchangeShownWith(folded)
          : { received: null, answer: null },
      ...(selection?.exchange ? { pagedExchange: this.sources.taskRecordExchange(folded) } : {}),
      openQuestions: (byWork.get(row.piece) ?? []).map((one) => one.requestId),
      children,
      resources,
      ...(pages === undefined ? {} : { pages }),
      rowsUnread: unread.count,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  childrenOnTheRecord(
    piece: string,
    waiting: (id: string) => WhatAConversationIsWaitingOn,
    unread: RowsUnread,
  ): readonly PieceRow[] {
    return this.foldChildren(this.sources.store.childrenOf(piece), waiting, unread)
  }

  private foldChildren(
    children: readonly WorkRow[],
    waiting: (id: string) => WhatAConversationIsWaitingOn,
    unread: RowsUnread,
  ): readonly PieceRow[] {
    const owned = new Map<string, readonly PieceRow[]>()
    return children.flatMap((child) => {
      let folded = owned.get(child.owner)
      if (folded === undefined) {
        folded = composeWhatEachPieceIsWaitingOn(
          this.sources.store.piecesOwnedBy(child.owner, unread),
          waiting,
        )
        owned.set(child.owner, folded)
      }
      const one = folded.find((row) => row.piece === child.piece)
      return one === undefined ? [] : [one]
    })
  }

  /**
   * Compose the window's outgoing-work snapshot with the live relationship facts. The walk under
   * its open work and the time it was read are added by the caller, after that walk.
   */
  whoCalledWhom(
    sessionId: string,
    workGivenOut: LedgerWalk<WorkEdge>,
  ): Omit<WhoCalledWhom, 'underItsOpenWork' | 'readAt'> {
    // From the store, not the live slot.
    const parentOf = this.sources.store.parentOf(sessionId)
    const parent = parentOf === null ? null : this.sources.spawnEdge(parentOf)
    const children = this.sources.store.spawnedBy(sessionId)
    const workTakenIn = this.sources.store.workThisOneWasGiven(sessionId)
    const named = new Set<string>([sessionId])
    if (parentOf !== null) named.add(parentOf)
    for (const row of children.rows) named.add(row.conversation)
    for (const edge of [...workGivenOut.rows, ...workTakenIn.rows]) {
      if (edge.from !== null) named.add(edge.from)
      named.add(edge.to)
    }
    return {
      conversation: sessionId,
      parent,
      // Listed field by field rather than spreading `children`, so the type checks each field this
      // answer owes.
      children: {
        walk: children.walk,
        ledgers: children.ledgers,
        rowsUnread: children.rowsUnread,
        ...ledgersSkippedOf(children.ledgersSkipped),
        // Running state comes from the host's slots, which the database does not hold.
        rows: children.rows.map((row) => ({
          ...row,
          running: this.sources.runningStateOf(row.conversation),
        })),
      },
      // The walk's own counts are passed through: they say what was read, not what was found.
      workGivenOut: this.sources.markedForAPerson(workGivenOut),
      workTakenIn: this.sources.markedForAPerson(workTakenIn),
      lastReported: this.sources.lastReportedOf(named),
    }
  }

  /**
   * 1477 · The conversations started for an open piece under this one's work, all the way down.
   * Starts from the snapshot's own outgoing work, then reads each level's open given work at once:
   * each giver's fold reads every ledger it gave to, so with a window worker it is folded there.
   */
  async underItsOpenWork(sessionId: string, given: LedgerWalk<WorkEdge>): Promise<string[]> {
    const store = this.sources.store
    const seen = new Set([sessionId])
    const found: string[] = []
    let open: readonly { readonly piece: string; readonly owner: string }[] = given.rows
      .filter((edge) => TASK_IS_OPEN[edge.state])
      .map((edge) => ({ piece: edge.piece, owner: edge.to }))
    while (open.length > 0) {
      const next: string[] = []
      for (const { piece, owner } of open) {
        if (seen.has(owner) || store.firstTaskOf(owner)?.piece !== piece) continue
        seen.add(owner)
        found.push(owner)
        next.push(owner)
      }
      open = await this.sources.openWorkGivenBy(next)
    }
    return found
  }

  private localTurnFacts(
    conversation: string,
    currentPiece: string | null,
    unread = rowsUnreadOnce(),
    pieces = (id: string) => this.sources.currentStore().turnBlockPiecesOwnedBy(id, unread),
    ledger = (id: string): ItsLedger => ({
      routings: this.sources.currentStore().routedRequestsOf(id, unread),
      raised: this.sources.currentStore().questionsRaisedIn(id, unread),
    }),
  ) {
    const facts: { -readonly [K in keyof TurnBlockFacts]: TurnBlockFacts[K] } =
      incompleteTurnBlock()
    let mine: readonly PieceRow[] = []
    try {
      const root = this.sources.currentStore().rootOf(conversation)
      if (root !== null) {
        const lines = this.sources.currentStore().turnBlockRootLines(root.piece)
        if (lines !== null)
          facts.current = {
            kind: 'piece',
            label: root.label,
            title: lines.title,
          }
      }
      mine = pieces(conversation)
      const open = mine.filter((row) => TASK_IS_OPEN[row.state])
      if (
        root !== null &&
        open.length > 0 &&
        unread.count === 0 &&
        unread.ledgersSkipped === 0 &&
        this.sources.isPersonsConversation(conversation)
      )
        facts.openHeldCount = open.length
      if (root === null || open.some((row) => row.piece === currentPiece)) {
        const selected =
          open.find((row) => row.piece === currentPiece) ??
          (open.length === 1 ? open[0] : undefined)
        facts.current =
          selected === undefined
            ? open.length === 0
              ? { kind: 'none' }
              : {
                  kind: 'ambiguous',
                  labels: open.slice(0, 5).map((row) => row.label),
                  more: Math.max(0, open.length - 5),
                }
            : {
                kind: 'piece',
                label: selected.label,
                title: selected.title,
              }
      }
      const ownLedger = ledger(conversation)
      const instructions = this.sources
        .currentStore()
        .instructionAsksWaitingIn(conversation, unread)
      if (instructions === null) throw new Error('turn instruction waits unavailable')
      if (unread.count > 0 || unread.ledgersSkipped > 0) throw new Error('turn facts incomplete')
      const personRequests = ownLedger.routings.filter(
        (row) => row.went.to === 'a-person' && REQUEST_IS_OPEN[row.state],
      )
      facts.questions = ownLedger.routings
        .filter((row) => REQUEST_IS_OPEN[row.state])
        .flatMap((row) => {
          const raised = ownLedger.raised.get(row.requestId)
          return raised?.raisedBy === 'this-app'
            ? [
                {
                  id: row.requestId,
                  askedAt: row.at,
                  prompt: raised.prompt,
                  recipient:
                    row.went.to === 'a-person'
                      ? 'the person'
                      : row.parent === null
                        ? 'the recipient'
                        : this.sources.conversationLine(row.parent),
                },
              ]
            : []
        })
      facts.waiting = this.whoWaitsOnIt(conversation)
      return { facts, mine, instructions, personRequests }
    } catch (error) {
      console.warn(`turn block facts unavailable for ${conversation}: ${errorMessage(error)}`)
      return { facts, mine, instructions: undefined, personRequests: undefined }
    }
  }

  async prepareTurnBlock(
    conversation: string,
    currentPiece: string | null,
    cache: Pick<WindowReadCache, 'sample' | 'readAtStamp'>,
  ): Promise<PreparedTurnBlock> {
    const query: WindowReadQuery = { kind: 'pieces-given', givers: [conversation] }
    const atUse = (facts: TurnBlockFacts, unmoved: () => boolean): PreparedTurnBlock => ({
      facts,
      unmoved,
      atUse: () => {
        this.sources.checkCommitted()
        return unmoved() ? facts : this.localTurnFacts(conversation, currentPiece).facts
      },
    })
    const incomplete = (): PreparedTurnBlock => atUse(incompleteTurnBlock(), () => false)
    // The wait is bounded as a whole: past the limit the turn goes with the incomplete block, and
    // the reads still to come are not asked.
    const startedAt = Date.now()
    let reads = 0
    let past = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<typeof PAST>((resolve) => {
      timer = setTimeout(() => resolve(PAST), TURN_BLOCK_WAIT_MS)
    })
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        this.sources.checkCommitted()
        const before = cache.sample(query)
        if (before === null) return incomplete()
        const identities = new Map<string, readonly string[]>()
        const reading = this.factsForTheTurnBlock(
          conversation,
          currentPiece,
          async (givers, andTheirHolders) => {
            reads += 1
            const read = await cache
              .readAtStamp({
                kind: 'pieces-given',
                givers,
                ...(andTheirHolders === true ? { andTheirHolders } : {}),
              })
              .finally(() => {
                // Nobody waits any more, whether it answered or failed.
                if (past) throw new TurnBlockLimitPassed()
              })
            if (read === undefined) throw new Error('turn helper reader unavailable')
            if (read.result.kind !== 'pieces-given')
              throw new Error('unexpected turn helper answer')
            const { value, skipped } = read.result.pieces
            return { value: withoutBrief(value), skipped }
          },
          identities,
        )
        reading.catch(() => undefined)
        const facts = await Promise.race([reading, limit])
        if (facts === PAST) {
          past = true
          console.warn(
            `turn block limit passed for ${conversation} after ${reads} reads in ${Date.now() - startedAt} ms`,
          )
          return incomplete()
        }
        const unmoved = () => {
          this.sources.checkCommitted()
          return (
            sameWindowWriter(before, cache.sample(query)) &&
            [...identities].every(([id, ids]) => {
              const now = this.sources.idsForTurnRead(id)
              return now.length === ids.length && now.every((one, at) => one === ids[at])
            })
          )
        }
        if (unmoved()) return atUse(facts, unmoved)
      }
    } finally {
      clearTimeout(timer)
    }
    // None of the mixed pages may escape. The established incomplete block keeps the turn usable.
    return incomplete()
  }

  /** Read bounded current work and waits without staging or committing a turn snapshot. */
  async factsForTheTurnBlock(
    conversation: string,
    currentPiece: string | null,
    openWorkGivenBy: (
      givers: string[],
      andTheirHolders?: true,
    ) => Promise<WindowFact<readonly PieceRow[]>>,
    identities = new Map<string, readonly string[]>(),
  ): Promise<TurnBlockFacts> {
    const unread = rowsUnreadOnce()
    const owners = new Set<string>([conversation])
    const held = new Map<string, readonly PieceRow[]>()
    const ledgers = new Map<string, ItsLedger>()
    const unreadOwners = new Set<string>()
    let candidatesRead = 0
    let helpersIncomplete = false
    const admit = (id: string): void => {
      if (!owners.has(id) && owners.size > TURN_HELPER_OWNERS)
        throw new Error('turn helper owner bound')
      owners.add(id)
    }
    const pieces = (id: string): readonly PieceRow[] => {
      admit(id)
      let rows = held.get(id)
      if (rows === undefined) {
        const before = unread.count + unread.ledgersSkipped
        rows = this.sources.currentStore().turnBlockPiecesOwnedBy(id, unread)
        if (unread.count + unread.ledgersSkipped > before) unreadOwners.add(id)
        held.set(id, rows)
      }
      return rows
    }
    const ledger = (id: string): ItsLedger => {
      admit(id)
      let read = ledgers.get(id)
      if (read === undefined) {
        read = {
          routings: this.sources.currentStore().routedRequestsOf(id, unread),
          raised: this.sources.currentStore().questionsRaisedIn(id, unread),
        }
        ledgers.set(id, read)
      }
      return read
    }
    const given = new Map<string, readonly PieceRow[]>()
    const helperRows = new Map<string, AHelperInTheTurn>()
    /** What each giver gave that is still open, newest first, as the reader answered it. */
    const openGiven = new Map<string, readonly PieceRow[]>()
    /** Why the second question had no answer, for the holders it was asked for. */
    let unanswered: unknown
    const itsIds = (id: string): readonly string[] => {
      const ids = [...this.sources.idsForTurnRead(id)]
      identities.set(id, ids)
      if (ids.length > TURN_HELPER_OWNERS) throw new Error('turn giver bound')
      return ids
    }
    const readOpenWork = async (givers: string[], andTheirHolders?: true): Promise<void> => {
      const { value, skipped } = await openWorkGivenBy(givers, andTheirHolders)
      // A ledger that could not be read at all may hold open work. A single unread row is left to the
      // holders opened below, or one in a ledger that ended long ago would mark every footer.
      if (skipped.some(([, rows]) => rows.includes(THE_WHOLE_LEDGER))) helpersIncomplete = true
      const answered = new Set(givers)
      if (andTheirHolders === true)
        for (const row of value) if (givers.includes(row.giver ?? '')) answered.add(row.owner)
      for (const giver of answered)
        openGiven.set(
          giver,
          value
            .filter((row) => row.giver === giver)
            .sort((a, b) => b.givenAt - a.givenAt || (a.piece < b.piece ? 1 : -1)),
        )
    }
    const answeredFor = (id: string): readonly PieceRow[] =>
      itsIds(id).flatMap((giver) => {
        const rows = openGiven.get(giver)
        if (rows === undefined) throw unanswered ?? new Error('turn helper was not read')
        return rows
      })
    /** The open work the conversation gave, each piece as its holder's own ledger has it now. */
    const helpersOf = (id: string): readonly PieceRow[] => {
      const rows: PieceRow[] = []
      for (const candidate of answeredFor(id)) {
        let row: PieceRow | undefined
        try {
          row = pieces(candidate.owner).find(
            (one) => one.piece === candidate.piece && one.giver === candidate.giver,
          )
        } catch {
          unreadOwners.add(candidate.owner)
        }
        if (row !== undefined && !TASK_IS_OPEN[row.state]) continue
        candidatesRead += 1
        if (candidatesRead > TURN_HELPER_PIECES) {
          helpersIncomplete = true
          break
        }
        if (row === undefined || unreadOwners.has(candidate.owner)) {
          helpersIncomplete = true
          continue
        }
        rows.push(row)
      }
      return rows.sort((a, b) => a.givenAt - b.givenAt || a.piece.localeCompare(b.piece))
    }
    const helperNames = new Map<string, string>()
    const local = this.localTurnFacts(conversation, currentPiece, unread, pieces, ledger)
    const { current, questions, openHeldCount } = local.facts
    const { mine, instructions, personRequests } = local
    let personWait: string | null = null
    let nobodyWaiting = false
    let replyQuestionTurn: string | null = null
    if (instructions === undefined || personRequests === undefined) return local.facts
    try {
      await readOpenWork([...itsIds(conversation)], true)
      const raw = helpersOf(conversation)
      given.set(conversation, raw)
      // Resolve in the same order as synchronous wait composition, with one shared budget.
      // A failed helper ledger must not consume any of that helper's child allowance.
      const failed = new Map<string, unknown>()
      const helpersToRead = new Set([
        ...raw.filter((row) => TASK_IS_OPEN[row.state]).map((row) => row.owner),
        ...mine.filter((row) => TASK_IS_OPEN[row.state]).map((row) => row.owner),
      ])
      // A holder that stands for conversations it took the place of: the reader does not know them.
      const others = [...helpersToRead]
        .flatMap((id) => [...this.sources.idsForTurnRead(id)])
        .filter((id) => !openGiven.has(id))
      // If that read fails, the holder it was for is found unread below.
      if (others.length > 0)
        await readOpenWork([...new Set(others)]).catch((error: unknown) => {
          if (error instanceof TurnBlockLimitPassed) throw error
          unanswered = error
        })
      for (const id of helpersToRead) {
        try {
          ledger(id)
          if (!given.has(id)) given.set(id, answeredFor(id))
        } catch (error) {
          failed.set(id, error)
        }
      }
      const waits = this.sources.waitForTurnRead(
        unread,
        (id) => {
          if (failed.has(id)) throw failed.get(id)
          return ledger(id)
        },
        (id) => {
          const rows = given.get(id)
          if (rows === undefined) throw new Error('turn helper was not prepared')
          return rows.filter((row) => TASK_IS_OPEN[row.state])
        },
      )
      const rawStates = new Map(raw.map((row) => [row.piece, row.state]))
      const helpers = composeWhatEachPieceIsWaitingOn(raw, waits)
        .map((row) => this.sources.queueForTurnRead(row, { pieces: pieces(row.owner), waits }))
        .filter((row) => TASK_IS_OPEN[row.state])
      for (const row of helpers) {
        let name = helperNames.get(row.owner)
        if (name === undefined) {
          name = this.sources.whatToCallTheConversation(row.owner)
          helperNames.set(row.owner, name)
        }
        helperRows.set(row.piece, {
          piece: row.piece,
          label: row.label,
          owner: row.owner,
          conversation: this.sources.conversationLine(row.owner),
          name,
          state:
            row.state === 'waiting-on-the-person-who-wrote'
              ? TURN_BLOCK_WORDS.waitingOnThePerson
              : (workStateWord(row.state, row.stalledBecause) ?? null),
          givenAt: row.givenAt,
          changedAt:
            row.state === rawStates.get(row.piece) ? (row.lastRecordedChangeAt ?? null) : null,
          ...(row.providerTurnFailure === undefined
            ? {}
            : { providerTurnFailure: row.providerTurnFailure }),
          urgent:
            row.state === 'stalled' ||
            row.state === 'waiting-on-a-person' ||
            row.state === 'waiting-on-the-person-who-wrote' ||
            row.needsUserAction === true ||
            row.queueStalledAt != null,
        })
      }
      const personPieces = [...composeWhatEachPieceIsWaitingOn(mine, waits), ...helpers].filter(
        (row) =>
          TASK_IS_OPEN[row.state] &&
          (row.state === 'waiting-on-a-person' ||
            row.state === 'waiting-on-the-person-who-wrote' ||
            row.needsUserAction === true),
      )
      // Wait composition can read additional ledgers; check its result before claiming absence.
      if (
        unread.count > 0 ||
        unread.ledgersSkipped > 0 ||
        unreadOwners.size > 0 ||
        helpersIncomplete ||
        [...helperRows.values()].some((row) => row.state === null)
      )
        throw new Error('turn wait facts incomplete')
      const helperRules: string[] = []
      for (const owner of new Set(
        helpers.filter((row) => TASK_IS_OPEN[row.state]).map((row) => row.owner),
      )) {
        const rules = this.sources.currentStore().instructionAsksWaitingIn(owner, unread)
        if (rules === null) throw new Error('helper instruction waits unavailable')
        helperRules.push(...rules.map((row) => `${owner}:${row.asked.askId}`))
      }
      if (unread.count > 0 || unread.ledgersSkipped > 0)
        throw new Error('turn rule facts incomplete')
      const waitKeys = [
        ...personRequests.map((row) => row.requestId),
        ...instructions.map((row) => row.asked.askId),
        ...helperRules,
        ...personPieces.map((row) => row.piece),
      ].sort()
      personWait = JSON.stringify(waitKeys)
      nobodyWaiting = waitKeys.length === 0
      if (nobodyWaiting) {
        try {
          replyQuestionTurn = this.sources.currentStore().replyQuestionWithoutARequest(conversation)
        } catch {
          /* An unread reply supplies no hint; the independently read queue stays known. */
        }
      }
      return {
        helpers: [...helperRows.values()],
        waiting: local.facts.waiting,
        helpersIncomplete,
        questions,
        personWait,
        nobodyWaiting,
        replyQuestionTurn,
        current,
        openHeldCount,
      }
    } catch (error) {
      if (!(error instanceof TurnBlockLimitPassed))
        console.warn(`turn block facts unavailable for ${conversation}: ${errorMessage(error)}`)
      return {
        helpers: [...helperRows.values()],
        waiting: local.facts.waiting,
        helpersIncomplete: true,
        questions,
        personWait,
        nobodyWaiting,
        replyQuestionTurn,
        current,
        openHeldCount,
      }
    }
  }

  /**
   * The givers of its open pieces and the askers of its open questions, the same for the same
   * ledgers however much of them is kept. Null when a row of its own ledger cannot be read; the
   * askers' ledgers are read uncounted, so a torn row elsewhere does not empty every block. A
   * question open when the person stopped its last turn is left out until it ends another turn.
   */
  whoWaitsOnIt(conversation: string): WhoWaitsOnIt | null {
    try {
      const store = this.sources.currentStore()
      const unread = rowsUnreadOnce()
      const pieces = store.piecesOwnedBy(conversation, unread)
      const latest = new Map<string, RoutedRequest>()
      for (const id of this.sources.idsForTurnRead(conversation)) {
        for (const request of store.questionsRoutedTo(id)) {
          const itsKey = questionKey(request.askedBy, request.requestId)
          latest.delete(itsKey)
          latest.set(itsKey, request)
        }
      }
      const last = store.lastEndedTurn(conversation, unread)
      const stoppedAt = aPersonStoppedIt(last, () =>
        store.lastAskToStop(conversation, unread, 'work_interrupted'),
      )
        ? last.endedAt
        : null
      if (unread.count > 0 || unread.ledgersSkipped > 0) return null
      return {
        givers: pieces.flatMap((piece) =>
          TASK_IS_OPEN[piece.state] && piece.giver !== null
            ? [
                {
                  who: this.sources.conversationLine(piece.giver),
                  work: piece.label,
                },
              ]
            : [],
        ),
        askers: [...latest.values()].flatMap((request) =>
          REQUEST_IS_OPEN[request.state] &&
          request.went.to !== 'a-person' &&
          (stoppedAt === null || request.at > stoppedAt)
            ? [
                {
                  who: this.sources.conversationLine(request.askedBy),
                  id: request.requestId,
                  askedAt: request.at,
                },
              ]
            : [],
        ),
      }
    } catch (error) {
      console.warn(
        `runtime host could not read who waits on ${conversation}: ${errorMessage(error)}`,
      )
      return null
    }
  }

  oneWaitReadPerAnswer(
    unread: RowsUnread | undefined,
    ledger: (id: string) => StateLedger,
    workOut: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn {
    const read = (id: string): WhatAConversationIsWaitingOn => {
      // Share one routing read between the open-question and person-wait projections.
      const { routings, raised } = ledger(id)
      return {
        answers: new Set(openQuestionsByWork(routings, raised).keys()),
        aPerson: aPersonOwesAnAnswerIn(routings),
        // Open child pieces belong to the work each conversation gave, not its owned work.
        childrenOpen: new Set(workOut(id).map((one) => one.parent)),
        itsServerWasRemoved: this.sources.currentStore().itsServerWasRemoved(id),
      }
    }
    // With a tally, a read that throws is skipped and reads as NOTHING_IT_WAITS_ON.
    return oncePerAnswer((id) =>
      readOrSkip(id, unread?.in(id), NOTHING_IT_WAITS_ON, () => read(id)),
    )
  }

  /** Keep the two ledger reads together for one answer, never as host state. */
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger {
    return oncePerAnswer((id): ItsLedger => ({
      routings: this.sources.currentStore().routedRequestsOf(id, unread),
      raised: this.sources.currentStore().questionsRaisedIn(id, unread),
    }))
  }

  /** Read open given work once per identity chain and answer, oldest give first. */
  oneWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf {
    return oncePerAnswer((id) =>
      openGivenWork(this.sources.idsForTurnRead(id), (one) =>
        this.sources.currentStore().piecesGivenBy(one, unread, 'open'),
      ),
    )
  }
}

export interface TurnBlockFacts {
  readonly waiting?: WhoWaitsOnIt | null
  readonly helpers: readonly AHelperInTheTurn[]
  readonly helpersIncomplete: boolean
  readonly questions: readonly AQuestionItHasOpen[] | null
  readonly personWait: string | null
  readonly nobodyWaiting: boolean
  readonly replyQuestionTurn: string | null
  readonly current: CurrentWorkInTheTurn
  readonly openHeldCount: number
  readonly shown?: readonly ShownLately[]
}

export interface PreparedTurnBlock {
  readonly facts: TurnBlockFacts
  unmoved(): boolean
  atUse(): TurnBlockFacts
}

export function incompleteTurnBlock(): TurnBlockFacts {
  return {
    helpers: [],
    helpersIncomplete: true,
    questions: null,
    personWait: null,
    nobodyWaiting: false,
    replyQuestionTurn: null,
    current: { kind: 'unavailable' },
    openHeldCount: 0,
  }
}
