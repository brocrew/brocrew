import { openGivenWork, type WindowReadCache } from '../database'
import type { WhoWaitsOnIt } from './what-this-app-adds-to-a-turn'
import { boardPieces, ledgersSkippedOf, oncePerAnswer, readOrSkip } from '../db/session-store'
import { rowsUnreadOnce } from '../../shared/rows-unread'
import type { SessionStore, WorkRow } from '../db/session-store'
import type { RowsUnread } from '../../shared/rows-unread'
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import {
  composeWhatEachPieceIsWaitingOn,
  NOTHING_IT_WAITS_ON,
} from '../../shared/task-wait-vocabulary'
import type { PieceRow, WhatAConversationIsWaitingOn, StateWork } from '../../shared/task-contracts'
import { openQuestionsByWork, aPersonOwesAnAnswerIn } from '../../shared/questions'
import type { LedgerWalk } from '../../shared/question-contracts'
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
import { TurnFacts, type PreparedTurnBlock, type TurnFactSources } from './turn-facts'

export { incompleteTurnBlock, type PreparedTurnBlock, type TurnBlockFacts } from './turn-facts'

export type WaitReadForAnswer = (unread: RowsUnread) => (id: string) => WhatAConversationIsWaitingOn

interface WorkReadSources extends TurnFactSources {
  readonly prepareWaits: (owners: readonly string[]) => Promise<WaitReadForAnswer>
  readonly currentStore: () => ReturnType<TurnFactSources['currentStore']> &
    Pick<SessionStore, 'itsServerWasRemoved' | 'piecesGivenBy'>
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
  private readonly turnFacts: TurnFacts

  constructor(private readonly sources: WorkReadSources) {
    this.turnFacts = new TurnFacts(sources)
  }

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

  /** What a turn is told about its conversation's work ({@link TurnFacts}). */
  prepareTurnBlock(
    conversation: string,
    currentPiece: string | null,
    cache: Pick<WindowReadCache, 'sample' | 'readAtStamp'>,
  ): Promise<PreparedTurnBlock> {
    return this.turnFacts.prepareTurnBlock(conversation, currentPiece, cache)
  }

  turnBlockWithoutWorkGiven(conversation: string, currentPiece: string | null): PreparedTurnBlock {
    return this.turnFacts.turnBlockWithoutWorkGiven(conversation, currentPiece)
  }

  whoWaitsOnIt(conversation: string): WhoWaitsOnIt | null {
    return this.turnFacts.whoWaitsOnIt(conversation)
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
