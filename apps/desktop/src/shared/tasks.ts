export { givenByAConversation } from './given-by-a-conversation'
import type { ActedBy } from './who-did-it'
import type { PersistedEventInfo, TranscriptEvent } from './conversation-events'
import type {
  PieceRow,
  PieceWaitingOnWhoWrote,
  StoppedOnALimit,
  StoppedOnALogin,
  TaskStallCause,
  TaskState,
  TurnLimitOnTheRow,
} from './task-contracts'
import { whoCancelledIt, type AskToStop } from './how-work-stopped'
import {
  aNoteExpectsNoReply,
  aPersonDrove,
  aPersonOpenedTheTurnFor,
  failureAtTurnEnd,
  limitAtTurnEnd,
  theDriveOf,
  withProviderFailure,
} from './piece-fold'
import type { AsTheCutLeftIt, PieceFold } from './piece-fold'
import {
  AN_ASK_RIDES_ON,
  A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON,
  ITS_OWNER_RUNNING_AGAIN_DRIVES_IT,
} from './stalled-work'
import { aPersonsOwnWords } from './a-persons-own-words'
import { theWaitItMarks } from './wait-mark'
import { TASK_IS_OPEN } from './work-report-contracts'
import {
  asWaitingOnPurpose,
  readsAsWaitingOnPurpose,
  theStateAsRead,
  withoutTheWait,
} from './piece-waiting-on-purpose'
export { theStateAsRead } from './piece-waiting-on-purpose'

export const waitsOnWhoWrote = (row: PieceRow): row is PieceWaitingOnWhoWrote =>
  row.state === 'waiting-on-the-person-who-wrote'

/**
 * Event types about one piece. Keep in step with the events_work_idx partial index in
 * db/schema.ts: the index only serves a query whose type list implies its own, and
 * history-reader builds its SQL from this list.
 */
export const PIECE_EVENT_TYPES = [
  'work_given',
  'work_replied',
  'work_taken_back',
  'work_retitled',
  'work_status_set',
  'work_rebriefed',
  'work_closed',
] as const satisfies readonly TranscriptEvent['type'][]

/** The three stall fields of a row that is not stalled: one fact, always written together. */
const NOT_STALLED = { stalledBecause: null, stalledAt: null, stalledBy: null } as const

/**
 * Folds one conversation's ledger, handed in ordinal order, into its piece rows; pure, one pass.
 * A held message with no ending looks the same whether the app is live or crashed, so the fold
 * reports it as waiting and SessionStore.settleStrandedMessages / settleRestartedWork write the
 * missing ending at startup.
 */
export function derivePieces(
  owner: string,
  entries: Iterable<PersistedEventInfo>,
  options: {
    readonly trackChanges?: boolean
    readonly checkState?: (state: readonly unknown[], complete?: boolean) => void
    /** The source ordinal of each observed stall, kept outside the public piece row. */
    readonly onStall?: (piece: string, ordinal: number) => void
    /**
     * Whether the provider wakes the conversation when its background work ends (its
     * backgroundWake capability); without it, background work holds no piece.
     */
    readonly backgroundWakesIt?: boolean
    /** The conversation's provider, named on a login-refused stall. */
    readonly provider?: TurnLimitOnTheRow['provider']
    /** Where an earlier fold of the same ledger stood: only the rows after it are in `entries`. */
    readonly from?: PieceFold
    /** Told where this fold stands after its last row, to be carried on from there later. */
    readonly keep?: (fold: PieceFold) => void
  } = {},
): readonly PieceRow[] {
  const from = options.from
  const rows: PieceRow[] = [...(from?.rows ?? [])]
  const changeTimes = new Map<string, { at: number; order: number }>(from?.changeTimes)
  let changeAt = from?.changeAt ?? 0
  let changeOrder = from?.changeOrder ?? 0
  let sourceOrdinal = from?.sourceOrdinal ?? -1
  const noteChange = (before: PieceRow, after: PieceRow): void => {
    if (
      options.trackChanges &&
      (theStateAsRead(before) !== theStateAsRead(after) ||
        before.statusLine !== after.statusLine ||
        before.providerTurnFailure !== after.providerTurnFailure ||
        before.definitionOfDone !== after.definitionOfDone) &&
      (changeTimes.get(after.piece)?.order ?? -1) <= changeOrder
    )
      changeTimes.set(after.piece, { at: changeAt, order: changeOrder })
  }
  // PieceRow is readonly to callers, so the fold keeps its own mutable entries per open piece.
  const open = new Map<string, { row: PieceRow; index: number }>(from?.open)
  // Every piece's row index, open or ended: reply_undelivered and title/status/brief lines can
  // land after a piece has left open.
  const indexOfPiece = new Map<string, number>(from?.indexOfPiece)
  const byMessage = new Map<string, string>(from?.byMessage)
  const rebriefsToHold = new Set<string>(from?.rebriefsToHold)
  const rebriefsHeld = new Map<string, string>(from?.rebriefsHeld)
  const rewrite = (
    piece: string,
    held: { readonly row: PieceRow; readonly index: number },
    next: PieceRow,
  ): void => {
    noteChange(held.row, next)
    rows[held.index] = next
    if (open.has(piece)) open.set(piece, { row: next, index: held.index })
  }
  /** Ends a piece's wait on purpose: a follow-up naming it, or a new brief reaching its holder. */
  const endTheWaitOf = (piece: string): void => {
    const index = indexOfPiece.get(piece) ?? -1
    const held = rows[index]
    if (held?.statusLine?.waiting !== true) return
    rewrite(piece, { row: held, index }, { ...held, statusLine: withoutTheWait(held.statusLine) })
  }
  // Ids of questions the parent could answer; only the ids, since what happened to each question
  // is deriveRoutedRequests' answer.
  const travelled = new Set<string>(from?.travelled)
  /**
   * The ask to stop that the next turn ending belongs to; the last ask wins. Cleared by that ending
   * or by the next user_turn, so a stale ask never names someone as stopping a later turn.
   */
  let asked: Pick<AskToStop, 'by' | 'asker'> | null = from?.asked ?? null
  /** Whose words last drove each piece; notes preserve the author behind an existing person wait. */
  const whoseWordsDroveItLast = new Map<string, boolean>(from?.whoseWordsDroveItLast)
  let aPersonOpenedThisTurnFor = from?.aPersonOpenedThisTurnFor ?? null
  const workDrivenThisTurn = new Set(from?.workDrivenThisTurn)
  const aPersonOpenedItFor = (piece: string): boolean => whoseWordsDroveItLast.get(piece) === true
  /**
   * For each piece waiting on the person who wrote: when and on what cause it began waiting,
   * restored if a reply held for it is taken back.
   */
  const waitsOnWhoWroteSince = new Map(from?.waitsOnWhoWroteSince)

  // Only the reply carries agent-written fields. settle clears the stall fields; only stall sets
  // them, so a cause exists exactly when the state is stalled.
  const settle = (
    piece: string,
    state: Exclude<TaskState, 'stalled'>,
    at: number,
    /** Whose act ended the row; null names nobody. */
    by: string | null,
    carried: Pick<
      PieceRow,
      | 'outcome'
      | 'summary'
      | 'resources'
      | 'needsUserAction'
      | 'statusLine'
      | 'resultDocument'
      | 'savedMethod'
    > | null = null,
    actor?: ActedBy,
  ): void => {
    const held = open.get(piece)
    if (held === undefined) return
    // stalled is an open state, so only closed states stamp endedAt.
    const endedAt = TASK_IS_OPEN[state] ? held.row.endedAt : at
    // endedBy is stamped and kept by the same rule as endedAt.
    const endedBy = TASK_IS_OPEN[state] ? held.row.endedBy : by
    const next: PieceRow = {
      ...(TASK_IS_OPEN[state] ? held.row : withProviderFailure(held.row, null)),
      ...(carried ?? {}),
      endedBy,
      ...(actor === undefined || TASK_IS_OPEN[state] ? {} : { endedByActor: actor }),
      state,
      endedAt,
      ...NOT_STALLED,
    }
    noteChange(held.row, next)
    rows[held.index] = next
    if (TASK_IS_OPEN[state]) open.set(piece, { row: next, index: held.index })
    else {
      open.delete(piece)
      if (held.row.messageId !== null) byMessage.delete(held.row.messageId)
    }
  }

  /**
   * The only way into stalled. Stalled is open, so nothing is stamped and a later reply or turn
   * still reaches the piece.
   */
  const stall = (
    piece: string,
    cause: TaskStallCause,
    at: number,
    /** The ask of the turn that ended; defaults to the current one. */
    by: PieceRow['stalledBy'] = asked,
    /** ⚑ What was running in the background for it and stopped — {@link PieceRow.stoppedInTheBackground}. */
    stopped: readonly string[] = [],
    /** The usage limit its turn ended on. */
    limit?: StoppedOnALimit,
    /** An earlier login stall this one restores. */
    login?: StoppedOnALogin,
  ): void => {
    const held = open.get(piece)
    if (held === undefined) return
    // could_not_be_reopened is final: later rows do not re-word it.
    if (held.row.stalledBecause === 'could_not_be_reopened') return
    // ⚑ Written or dropped at every stall, so a row never carries an earlier stall's list or limit.
    const {
      stoppedInTheBackground: earlier,
      stoppedOnALimit: earlierLimit,
      stoppedOnALogin: earlierLogin,
      ...unstalled
    } = held.row
    void earlier
    void earlierLimit
    void earlierLogin
    const next: PieceRow = {
      ...unstalled,
      ...(stopped.length > 0 ? { stoppedInTheBackground: stopped } : {}),
      ...(limit === undefined ? {} : { stoppedOnALimit: limit }),
      // Marked reopened when a reopened row came since the refusal.
      ...(login === undefined
        ? {}
        : {
            stoppedOnALogin:
              login.reopened || reopenedSinceItsLoginWasRefused
                ? { ...login, reopened: true }
                : login,
          }),
      state: 'stalled',
      endedAt: null,
      stalledBecause: cause,
      stalledAt: at,
      // Only turn-ending causes carry who asked; restart, unsent message and replacement stalls
      // have no turn for an ask to precede.
      stalledBy: AN_ASK_RIDES_ON[cause] ? by : null,
    }
    rewrite(piece, held, next)
    options.onStall?.(piece, sourceOrdinal)
  }

  /**
   * A working piece whose drive ended with it open stalls on the drive's cause, unless a person's
   * own words opened the turn, it ended on its own and nobody asked it to stop: then it waits on
   * that person (who asked, or who wrote if a conversation gave it).
   */
  const endedWithItOpen = (
    piece: string,
    cause: TaskStallCause,
    at: number,
    by: PieceRow['stalledBy'] = asked,
    stopped: readonly string[] = [],
    limit?: StoppedOnALimit,
    login?: StoppedOnALogin,
    /** Whether a person's own words opened the turn this ends, for this piece. */
    aPersonWroteIt = aPersonOpenedItFor(piece),
    /** When it began waiting on that person, if restored from a held reply. */
    since?: number,
  ): void => {
    const held = open.get(piece)
    if (held === undefined) return
    if (!aPersonWroteIt || by !== null || !A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON[cause]) {
      stall(piece, cause, at, by, stopped, limit, login)
      return
    }
    const given = held.row.giver !== null
    rewrite(piece, held, {
      ...held.row,
      state: given ? 'waiting-on-the-person-who-wrote' : 'waiting-on-the-person-who-asked',
      endedAt: null,
      ...NOT_STALLED,
    })
    if (given) waitsOnWhoWroteSince.set(piece, { at: since ?? at, cause })
  }

  /**
   * Messages waiting in this conversation's own queue, by id, each mapped to the piece it will
   * drive (or null for every open piece); a waiting message counts as driving work. Unnamed old
   * rows are not counted, or work could never stall.
   */
  const waitingToDriveIt = new Map(from?.waitingToDriveIt)
  const aWaitingMessageDrives = (piece: string, preservesPersonWait = false): boolean =>
    [...waitingToDriveIt.values()].some(
      ({ target, note }) =>
        (!preservesPersonWait || !note) && (target === null || target === piece),
    )
  /**
   * What a turn's end would have written for a piece while a queued message would drive it;
   * written later if no such message goes out. The row reads working meanwhile.
   */
  const heldForTheQueue = new Map(from?.heldForTheQueue)
  const holdsAPersonReply = (
    piece: string,
    held:
      { aPersonWroteIt?: boolean; by: PieceRow['stalledBy']; cause: TaskStallCause } | undefined,
  ): boolean => {
    const row = open.get(piece)?.row
    return (
      row !== undefined &&
      row.giver !== null &&
      held?.aPersonWroteIt === true &&
      held.by === null &&
      A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON[held.cause]
    )
  }
  /**
   * Background work and scheduled wake-ups the provider reports; each level row replaces, never
   * merges.
   */
  const inTheBackground = new Map<string, string>(from?.inTheBackground)
  const scheduled = new Map<string, string>(from?.scheduled)
  const backgroundWakesIt = options.backgroundWakesIt === true
  /** Pieces a drive ended on while waking background work ran. */
  const heldForTheBackground = new Map(from?.heldForTheBackground)
  /**
   * Pieces released by finished background work while the provider's wake was still due; the
   * wake's drive judges them again, or a refused-login stop stalls them on the login.
   */
  const stalledAsItsWakeWasDue = new Map<string, number>(from?.stalledAsItsWakeWasDue)
  /**
   * Set around the stop's endOfDrive so the drive it cut stalls login_refused, not
   * turn_interrupted.
   */
  let theStopWasARefusedLogin = from?.theStopWasARefusedLogin ?? false
  /** ⚑ …and that login was an API key a person saved (`onAKey` on the stop's `status`). */
  let theStopWasOnAKey = from?.theStopWasOnAKey ?? false
  /** A reopened row came since the last refused login, so later login stalls say reopened. */
  let reopenedSinceItsLoginWasRefused = from?.reopenedSinceItsLoginWasRefused ?? false
  let aTurnIsOpen = from?.aTurnIsOpen ?? false
  /**
   * A status: working began a drive with no turn open; until its turn row says what it drives (and
   * for a wake, which no message opens), it counts as driving every open piece.
   */
  let aDriveWaitsForItsTurn = from?.aDriveWaitsForItsTurn ?? false
  let pendingDriveAt = from?.pendingDriveAt ?? 0
  let pendingDriveOrder = from?.pendingDriveOrder ?? 0
  /**
   * Set by status working, cleared by a turn or a stop; older ledgers' wakes end on idle with no
   * turn row.
   */
  let driving = from?.driving ?? false
  /**
   * Interrupt bookkeeping: what an interrupted (or stop-asked) turn stalled is handed to the next
   * turn; once that turn answers every piece it named it goes back to the cut work provisionally,
   * and at its end anything not named since stands on its earlier stall again.
   */
  let cutByAnInterrupt = new Map<string, number>(from?.cutByAnInterrupt)
  let theTurnNames = from?.theTurnNames ? new Set(from.theTurnNames) : null
  let theTurnGoesBackTo = new Map<string, number>(from?.theTurnGoesBackTo)
  /**
   * What a stopped drive was driving, as the stop left each piece, for a next turn whose words
   * asked for that stop to carry on.
   */
  let theCutTurnDrove = new Map<string, AsTheCutLeftIt>(from?.theCutTurnDrove)
  const wentBackTo = new Map(from?.wentBackTo)
  /**
   * The conversation was replaced, so nothing will leave the queue: write each held piece's ending
   * now.
   */
  const nothingWillDriveIt = (at: number): void => {
    for (const [piece, was] of heldForTheQueue) {
      if (open.get(piece)?.row.state === 'working') {
        endedWithItOpen(
          piece,
          was.cause,
          at,
          was.by,
          was.stopped,
          undefined,
          was.login,
          was.aPersonWroteIt === true,
          was.since,
        )
      }
    }
    heldForTheQueue.clear()
  }

  /**
   * A person's own queued words are their reply: pieces waiting on them go back to working, held
   * for the queue with their earlier ending, so their list does not ask for a reply they already
   * wrote.
   */
  const aReplyIsHeldFor = (target: string | null): void => {
    for (const [piece, held] of [...open]) {
      if (held.row.state !== 'waiting-on-the-person-who-wrote') continue
      if (target !== null && target !== piece) continue
      const was = waitsOnWhoWroteSince.get(piece)
      if (was === undefined) continue
      heldForTheQueue.set(piece, {
        cause: was.cause,
        by: null,
        aPersonWroteIt: true,
        since: was.at,
      })
      rewrite(piece, held, { ...held.row, state: 'working' })
    }
  }

  /**
   * When no waking background work is left, the pieces it held end open; a later wake starts a new
   * drive.
   */
  const backgroundMoved = (
    at: number,
    /**
     * What a conversation's end stopped and its cause; held pieces stall on that, never on the
     * turn's own cause.
     */
    ended: {
      readonly cause: TaskStallCause
      readonly by: PieceRow['stalledBy']
      readonly stopped: readonly string[]
    } | null = null,
  ): void => {
    if (inTheBackground.size + scheduled.size > 0) return
    for (const [piece, was] of heldForTheBackground) {
      if (open.get(piece)?.row.state !== 'working') continue
      const why = ended ?? was
      // A message queued since, that will drive the piece, holds it instead.
      if (aWaitingMessageDrives(piece, ended === null && holdsAPersonReply(piece, was)))
        heldForTheQueue.set(piece, why)
      else {
        endedWithItOpen(
          piece,
          why.cause,
          at,
          why.by,
          ended?.stopped,
          undefined,
          ended === null ? was.login : undefined,
          ended === null && was.aPersonWroteIt === true,
        )
        if (ended === null && backgroundWakesIt) stalledAsItsWakeWasDue.set(piece, at)
      }
    }
    heldForTheBackground.clear()
  }

  /**
   * ⚑ **The drive that went back ends**: each piece it went back to that nothing named since stands
   * as its earlier stall again ({@link wentBackTo}) — a stall it was handed, put back, so it names
   * none of its own. Answers which.
   */
  const restoreTheEarlierStalls = (): string[] => {
    const restored: string[] = []
    for (const [piece, was] of wentBackTo) {
      if (open.get(piece)?.row.state !== 'working') continue
      stall(piece, was.cause, was.at, was.by, [], was.limit, was.login)
      restored.push(piece)
    }
    wentBackTo.clear()
    return restored
  }

  /** Drive the target work; informational notes keep existing person waits and their pending holds. */
  const drivenAgain = (target: string | null, preservesPersonWait = false): void => {
    // Driving a piece drops its queue and background holds; the next drive end decides again.
    for (const holds of [heldForTheQueue, heldForTheBackground]) {
      for (const piece of target === null ? [...holds.keys()] : [target]) {
        if (!preservesPersonWait || !holdsAPersonReply(piece, holds.get(piece))) holds.delete(piece)
      }
    }
    for (const [piece, held] of [...open]) {
      if (target !== null && piece !== target) continue
      if (aTurnIsOpen && !preservesPersonWait) workDrivenThisTurn.add(piece)
      if (held.row.state === 'waiting-on-the-person-who-wrote') {
        if (preservesPersonWait) continue
        rewrite(piece, held, { ...held.row, state: 'working' })
        continue
      }
      const cause = held.row.stalledBecause
      // A piece waiting on the person who asked is driven like a stall its owner running again
      // ends.
      if (held.row.state !== 'waiting-on-the-person-who-asked') {
        if (held.row.state !== 'stalled' || cause === null) continue
        if (!ITS_OWNER_RUNNING_AGAIN_DRIVES_IT[cause]) continue
      }
      rewrite(piece, held, { ...held.row, state: 'working', ...NOT_STALLED })
    }
  }

  /** A pending drive with no turn row naming a piece drove every open piece. */
  const aDriveNamedNothing = (): void => {
    if (!aDriveWaitsForItsTurn) return
    aDriveWaitsForItsTurn = false
    drivenAgain(null)
  }

  /**
   * Marks every open piece, because routing rows name no piece and the fold keeps only question
   * ids.
   */
  const noteTheLostQuestion = (requestId: string): void => {
    if (!travelled.has(requestId)) return
    for (const [piece, held] of [...open]) {
      if (held.row.questionLostAtRestart) continue
      rewrite(piece, held, { ...held.row, questionLostAtRestart: true })
    }
  }

  /**
   * One rule for every drive end (turn, wake, stop): each working piece is held for the queue, held
   * for the background, or ended open. A piece already held belongs to an earlier drive and keeps
   * its pending ending.
   */
  const endOfDrive = (
    interrupted: boolean,
    at: number,
    /** The usage limit the turn ended on. */
    limit?: StoppedOnALimit,
    /** The provider refused the conversation's login. */
    loginRefused = false,
    /** ⚑ …and that login was an API key a person saved (`onAKey`). */
    onAKey = false,
    /** Its provider would not bill the account the turn ran on (`billingRefused`). */
    billingRefused = false,
    providerFailure?: PieceRow['providerTurnFailure'] | null,
  ): void => {
    // The single producer of the turn stall causes, for turns, wakes and stops alike.
    const cause: TaskStallCause = interrupted
      ? 'turn_interrupted'
      : limit !== undefined
        ? 'provider_limited'
        : billingRefused
          ? 'billing_refused'
          : 'turn_ended'
    // A refused login, from the turn row or the stop that ended the session, overrides the cause.
    const onTheLogin = loginRefused || theStopWasARefusedLogin
    const because: TaskStallCause = onTheLogin ? 'login_refused' : cause
    const keyRefused = loginRefused ? onAKey : theStopWasARefusedLogin && theStopWasOnAKey
    const login: StoppedOnALogin | undefined = onTheLogin
      ? {
          reopened: false,
          ...(keyRefused ? { onAKey: true } : {}),
          ...(options.provider === undefined ? {} : { provider: options.provider }),
        }
      : undefined
    if (onTheLogin) reopenedSinceItsLoginWasRefused = false
    for (const [piece, held] of [...open]) {
      // A piece still waiting for its brief sees the running turn end before the brief goes out;
      // only working pieces belong to this drive.
      if (held.row.state !== 'working') continue
      if (heldForTheQueue.has(piece) || heldForTheBackground.has(piece)) continue
      if (
        providerFailure !== undefined &&
        workDrivenThisTurn.has(piece) &&
        !(held.row.statusLine?.on && readsAsWaitingOnPurpose(held.row))
      ) {
        rewrite(piece, held, withProviderFailure(held.row, providerFailure))
      }
      // A usage-limit or billing refusal is reported at once: anything waiting to drive the work
      // would hit the same refusal.
      const saidAtOnce = limit !== undefined || billingRefused
      const personWait =
        held.row.giver !== null &&
        aPersonOpenedItFor(piece) &&
        asked === null &&
        A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON[because]
      const ending = {
        cause: because,
        by: asked,
        ...(login ? { login } : {}),
        aPersonWroteIt: aPersonOpenedItFor(piece),
      }
      if (!saidAtOnce && aWaitingMessageDrives(piece, personWait)) {
        heldForTheQueue.set(piece, ending)
      } else if (!saidAtOnce && backgroundWakesIt && inTheBackground.size + scheduled.size > 0) {
        heldForTheBackground.set(piece, ending)
      } else endedWithItOpen(piece, because, at, asked, [], limit, login)
    }
  }

  /** Keeps a stalled piece's stall, to stand again if the drive going back to it names nothing. */
  const goBackTo = (piece: string, row: PieceRow, cause: TaskStallCause, at: number): void => {
    wentBackTo.set(piece, {
      cause,
      at,
      by: row.stalledBy,
      ...(row.stoppedOnALimit === undefined ? {} : { limit: row.stoppedOnALimit }),
      ...(row.stoppedOnALogin === undefined ? {} : { login: row.stoppedOnALogin }),
    })
  }

  /**
   * ⚑ **The open turn's owner has answered what it was started for, and the turn goes on: it goes
   * back to what the interrupt cut** — each still stalled by that interrupt is driven again,
   * remembering its stall ({@link wentBackTo}).
   */
  const goBackToWhatTheInterruptCut = (): void => {
    for (const [piece, cutAt] of theTurnGoesBackTo) {
      const held = open.get(piece)?.row
      if (held?.state !== 'stalled' || held.stalledAt !== cutAt) continue
      if (held.stalledBecause === null) continue
      goBackTo(piece, held, held.stalledBecause, cutAt)
      drivenAgain(piece)
    }
    theTurnGoesBackTo = new Map()
  }

  /**
   * ⚑ **A drive a stop cut has ended: note what it was driving, as the cut left it** — see
   * {@link theCutTurnDrove}. `heldBefore` is the background's hold as the drive's end found it.
   */
  const noteWhatTheCutDrove = (
    driven: readonly string[],
    wentBack: readonly string[],
    heldBefore: ReadonlySet<string>,
  ): void => {
    theCutTurnDrove = new Map()
    for (const piece of [...driven, ...wentBack]) {
      const row = open.get(piece)?.row
      if (row?.state === 'stalled' && row.stalledAt !== null) {
        theCutTurnDrove.set(piece, { stalledAt: row.stalledAt, wentBack: wentBack.includes(piece) })
      } else if (row?.state === 'waiting-on-the-person-who-asked') {
        theCutTurnDrove.set(piece, { waitsOnItsPerson: true })
      } else if (
        row?.state === 'working' &&
        heldForTheBackground.has(piece) &&
        !heldBefore.has(piece)
      ) {
        theCutTurnDrove.set(piece, { heldForTheBackground: true })
      }
    }
  }

  /**
   * ⚑ **The turn opened by words that asked for the stop carries on with what it cut** — each piece
   * still as the cut left it is driven again: as this turn's own, or, where the cut drive had only
   * gone back to it and this turn does not name it, provisionally again ({@link wentBackTo}).
   */
  const carryOnWithWhatTheCutDrove = (
    cut: ReadonlyMap<string, AsTheCutLeftIt>,
    startedFor: ReadonlySet<string> | null,
  ): void => {
    for (const [piece, how] of cut) {
      const row = open.get(piece)?.row
      if (row === undefined) continue
      if ('waitsOnItsPerson' in how) {
        if (row.state === 'waiting-on-the-person-who-asked') drivenAgain(piece)
      } else if ('heldForTheBackground' in how) {
        if (row.state === 'working' && heldForTheBackground.has(piece)) drivenAgain(piece)
      } else if (row.state === 'stalled' && row.stalledAt === how.stalledAt) {
        if (row.stalledBecause === null) continue
        if (how.wentBack && startedFor !== null && !startedFor.has(piece)) {
          goBackTo(piece, row, row.stalledBecause, how.stalledAt)
        }
        drivenAgain(piece)
      }
    }
  }

  const checkState = (complete = false) => {
    options.checkState?.(
      [
        rows,
        changeTimes,
        open,
        indexOfPiece,
        byMessage,
        travelled,
        whoseWordsDroveItLast,
        waitsOnWhoWroteSince,
        waitingToDriveIt,
        heldForTheQueue,
        inTheBackground,
        scheduled,
        heldForTheBackground,
        stalledAsItsWakeWasDue,
        cutByAnInterrupt,
        theTurnNames,
        theTurnGoesBackTo,
        theCutTurnDrove,
        wentBackTo,
      ],
      complete,
    )
  }

  for (const entry of entries) {
    checkState()
    changeAt = entry.at
    sourceOrdinal = entry.ordinal
    changeOrder += 1
    const event = entry.event
    if (event.type === 'user_turn') {
      stalledAsItsWakeWasDue.clear()
      // A new turn clears an older ask so it cannot name someone on this turn's ending; it clears
      // here, not at work_given, because work can be given while an older turn still runs.
      asked = null
      aTurnIsOpen = true
      workDrivenThisTurn.clear()
      aDriveWaitsForItsTurn = false
      // The turn drives what each of its delivered messages names, or every open piece when one
      // names none or no parts were read.
      const parts = event.parts ?? [event]
      const aPersonsFor = aPersonOpenedTheTurnFor(parts)
      aPersonOpenedThisTurnFor = aPersonsFor
      const substantive = parts.filter((one) => !aNoteExpectsNoReply(one))
      const named = parts.map(theDriveOf).filter((one): one is string => one !== null)
      const startedFor = parts.length > 0 && named.length === parts.length ? new Set(named) : null
      theTurnNames = startedFor
      const carriesOn =
        event.askedForTheStop === true ? theCutTurnDrove : new Map<string, AsTheCutLeftIt>()
      theCutTurnDrove = new Map()
      theTurnGoesBackTo =
        startedFor === null
          ? new Map()
          : new Map(
              [...cutByAnInterrupt].filter(
                ([piece]) => !startedFor.has(piece) && !carriesOn.has(piece),
              ),
            )
      cutByAnInterrupt = new Map()
      // Record whose words drove each piece this turn drives; informational notes keep an existing
      // person wait.
      const drivesEvery = parts.length === 0 || named.length < parts.length
      for (const piece of [...(drivesEvery ? open.keys() : []), ...named, ...carriesOn.keys()]) {
        if (
          (open.get(piece)?.row.state === 'waiting-on-the-person-who-wrote' ||
            holdsAPersonReply(piece, heldForTheQueue.get(piece)) ||
            holdsAPersonReply(piece, heldForTheBackground.get(piece))) &&
          parts.length > 0 &&
          !substantive.some((one) => theDriveOf(one) === null || theDriveOf(one) === piece)
        )
          continue
        whoseWordsDroveItLast.set(piece, aPersonDrove(aPersonsFor, piece))
      }
      // A follow-up naming a piece ends its wait on purpose; any other words leave it standing.
      for (const one of parts) {
        const followedUp = one.says === 'follow-up' ? theDriveOf(one) : null
        if (followedUp !== null) endTheWaitOf(followedUp)
      }
      carryOnWithWhatTheCutDrove(carriesOn, startedFor)
      if (parts.length === 0) drivenAgain(null)
      for (const one of parts) drivenAgain(theDriveOf(one), aNoteExpectsNoReply(one))
      continue
    }
    if (event.type === 'work_given') {
      const messageId = event.messageId ?? null
      const row: PieceRow = {
        piece: event.piece,
        label: event.label,
        parent: event.parent,
        title: event.title,
        brief: event.brief,
        definitionOfDone: event.definitionOfDone ?? null,
        giver: event.givenBy,
        owner,
        givenAt: entry.at,
        messageId,
        state: messageId === null ? 'working' : 'waiting',
        endedAt: null,
        endedBy: null,
        outcome: null,
        ...NOT_STALLED,
        questionLostAtRestart: false,
        summary: null,
        answerReachedNobody: false,
        resources: [],
        needsUserAction: false,
        statusLine: null,
        // Older gives carry no folder.
        ...(event.givenFolder === undefined ? {} : { givenFolder: event.givenFolder }),
        ...(event.asked === undefined ? {} : { asked: event.asked }),
        ...(messageId === null ? { briefHandedOver: true as const } : {}),
      }
      indexOfPiece.set(event.piece, rows.length)
      open.set(event.piece, { row, index: rows.length })
      if (messageId !== null) byMessage.set(messageId, event.piece)
      rows.push(row)
      // ⚑ Work its owner took on for a person in a turn: whose words opened that turn drove it.
      if (event.givenBy === null && aTurnIsOpen && aPersonOpenedThisTurnFor !== null) {
        whoseWordsDroveItLast.set(event.piece, aPersonDrove(aPersonOpenedThisTurnFor, event.piece))
      }
      continue
    }
    if (event.type === 'message_queued') {
      if (event.rebrief === true && event.piece !== undefined && event.messageId !== undefined) {
        if (rebriefsToHold.delete(event.piece)) rebriefsHeld.set(event.messageId, event.piece)
      }
      if (event.messageId !== undefined) {
        waitingToDriveIt.set(event.messageId, {
          target: theDriveOf(event),
          note: aNoteExpectsNoReply(event),
        })
      }
      if (event.messageId !== undefined && aPersonsOwnWords(event)) {
        aReplyIsHeldFor(theDriveOf(event))
      }
      continue
    }
    if (event.type === 'message_unqueued') {
      // Old rows have no messageId; matching undefined would close whichever piece was open.
      if (event.messageId === undefined) continue
      // A message that leaves unsent lets go of held work no remaining message drives. A sent one
      // lets go of nothing: several messages' endings precede the one turn that delivers them all.
      if (waitingToDriveIt.delete(event.messageId) && event.reason !== 'sent') {
        for (const [one, was] of [...heldForTheQueue]) {
          if (aWaitingMessageDrives(one, holdsAPersonReply(one, was))) continue
          heldForTheQueue.delete(one)
          if (open.get(one)?.row.state === 'working') {
            endedWithItOpen(
              one,
              was.cause,
              entry.at,
              was.by,
              was.stopped,
              undefined,
              was.login,
              was.aPersonWroteIt === true,
              was.since,
            )
          }
        }
      }
      const rebriefed = rebriefsHeld.get(event.messageId)
      rebriefsHeld.delete(event.messageId)
      if (rebriefed !== undefined && event.reason === 'sent') endTheWaitOf(rebriefed)
      const piece = byMessage.get(event.messageId)
      if (piece === undefined) continue
      if (event.reason === 'sent') {
        const held = open.get(piece)
        if (held !== undefined) {
          const next: PieceRow = {
            ...held.row,
            state: 'working',
            ...NOT_STALLED,
            briefHandedOver: true,
          }
          rewrite(piece, held, next)
        }
        continue
      }
      if (event.reason === 'cancelled') {
        // The row names nobody, whoever cancelled the held brief.
        settle(piece, 'withdrawn', entry.at, null)
        continue
      }
      // The app went away before the brief was handed over; that says nothing about the work, so it
      // stalls rather than closes.
      stall(piece, 'message_never_sent', entry.at)
      continue
    }
    if (event.type === 'work_replied') {
      // settle only reaches open pieces, so a reply to an unknown or already-closed piece changes
      // nothing.
      settle(event.piece, 'answered', entry.at, owner, {
        outcome: event.outcome,
        summary: event.summary,
        ...(event.savedMethod === undefined ? {} : { savedMethod: event.savedMethod }),
        resources: event.resources,
        ...(event.resultDocument === undefined ? {} : { resultDocument: event.resultDocument }),
        needsUserAction: event.needsUserAction === true,
        // The reply's summary is also its last status line.
        statusLine: { text: event.summary, by: owner, at: entry.at },
      })
      // Once every piece the turn was started for is answered, it goes back to what an interrupt
      // cut.
      if (aTurnIsOpen && theTurnNames?.delete(event.piece) === true && theTurnNames.size === 0) {
        theTurnNames = null
        goBackToWhatTheInterruptCut()
      }
      continue
    }
    if (event.type === 'reply_undelivered') {
      // Only on an answered row; rows naming no piece are skipped.
      if (event.piece === undefined) continue
      const index = indexOfPiece.get(event.piece)
      const answered = index === undefined ? undefined : rows[index]
      if (index !== undefined && answered?.state === 'answered') {
        rows[index] = { ...answered, answerReachedNobody: true }
      }
      continue
    }
    if (event.type === 'work_taken_back' || event.type === 'work_closed') {
      // Settle only an open piece; neither ending carries the holder's reply fields.
      // A null `by` on these rows records a person. A cancelled message can have an unknown actor.
      const actor =
        event.actor === undefined && event.by === null ? { who: 'a-person' as const } : event.actor
      const outcome = event.type === 'work_taken_back' ? 'withdrawn' : 'closed'
      settle(event.piece, outcome, entry.at, event.by, null, actor)
      continue
    }
    if (
      event.type === 'work_retitled' ||
      event.type === 'work_status_set' ||
      event.type === 'work_rebriefed'
    ) {
      // Not a state change; the newest line stands, open or ended. Lines about the owner's root
      // find no row and are skipped.
      if (event.type === 'work_rebriefed' && event.held === true) rebriefsToHold.add(event.piece)
      else if (event.type === 'work_rebriefed' && event.brief !== undefined)
        endTheWaitOf(event.piece)
      const index = indexOfPiece.get(event.piece)
      const held = index === undefined ? undefined : rows[index]
      if (index === undefined || held === undefined) continue
      let next: PieceRow =
        event.type === 'work_retitled'
          ? { ...held, title: event.title }
          : event.type === 'work_rebriefed'
            ? {
                ...held,
                ...(event.brief === undefined ? {} : { brief: event.brief }),
                ...(event.definitionOfDone === undefined
                  ? {}
                  : { definitionOfDone: event.definitionOfDone }),
              }
            : {
                ...held,
                statusLine: {
                  text: event.line,
                  by: event.by,
                  at: entry.at,
                  revision: entry.ordinal,
                  ...theWaitItMarks(event),
                },
              }
      if (event.type === 'work_status_set' && next.statusLine?.on && readsAsWaitingOnPurpose(next))
        next = withProviderFailure(next, null)
      rewrite(event.piece, { row: held, index }, next)
      // ⚑ **Its OWNER saying where it stands, while it runs, is its owner working it** — so the
      // line drives that piece. ⛔ Not its giver's line, nor a title or a new brief: none of those is
      // the owner at work.
      if (event.type === 'work_status_set' && event.by === owner && (aTurnIsOpen || driving)) {
        if (aTurnIsOpen && aPersonOpenedThisTurnFor !== null) {
          whoseWordsDroveItLast.set(
            event.piece,
            aPersonDrove(aPersonOpenedThisTurnFor, event.piece),
          )
        }
        drivenAgain(event.piece)
        // ⚑ Driven for real now, so its drive's end judges it as any other.
        wentBackTo.delete(event.piece)
      }
      continue
    }
    if (event.type === 'work_restarted') {
      // A drive the app went away in before its turn row came drove every open piece.
      aDriveNamedNothing()
      // Gone-back pieces keep their interrupt stall, not app_restarted.
      restoreTheEarlierStalls()
      cutByAnInterrupt = new Map()
      theCutTurnDrove = new Map()
      theTurnGoesBackTo = new Map()
      // Only named waiting or working pieces stall, which keeps the launch sweep idempotent. A
      // piece held for the background names what it waited on, since nothing ended it in the
      // ledger.
      const waitedOn = [...inTheBackground.values(), ...scheduled.values()]
      for (const piece of event.pieces ?? []) {
        const held = open.get(piece)
        if (held?.row.state === 'waiting' || held?.row.state === 'working') {
          stall(
            piece,
            'app_restarted',
            entry.at,
            asked,
            heldForTheBackground.has(piece) ? waitedOn : [],
          )
        }
      }
      continue
    }
    if (event.type === 'request_routed') {
      // A question routed without `because` is one the parent could answer, so a stranding can lose
      // it.
      if (event.because === undefined) travelled.add(event.requestId)
      continue
    }
    if (event.type === 'request_stranded') {
      // Not a state change; the request's own fold closes it stranded.
      noteTheLostQuestion(event.requestId)
      continue
    }
    if (event.type === 'user_decision') {
      // Only cancel asks the turn to stop (others answer a request); rows marked stopsNothing are
      // skipped. Assigned even with no actor, so an earlier ask is not credited.
      if (event.stopsNothing === true) continue
      if (event.outcome === 'cancel') asked = whoCancelledIt(event.by)
      continue
    }
    if (event.type === 'work_interrupted') {
      // Remembered for the turn ending that follows; that turn, not the ask, stalls the work.
      asked = { by: event.by, asker: event.by === 'an-agent' ? (event.agent ?? null) : null }
      continue
    }
    if (event.type === 'turn' && event.startedBy === 'the-provider' && !aTurnIsOpen) {
      // A turn the provider started with no turn open is a background wake's end, judged only if a
      // drive was running.
      if (driving) {
        aDriveNamedNothing()
        const heldBefore = new Set(heldForTheBackground.keys())
        const working = [...open]
          .filter(([, held]) => held.row.state === 'working')
          .map(([piece]) => piece)
        endOfDrive(
          event.state === 'interrupted',
          entry.at,
          limitAtTurnEnd(event, entry.at),
          event.state === 'failed' && event.loginRefused === true,
          event.state === 'failed' && event.onAKey === true,
          event.state === 'failed' && event.billingRefused === true,
        )
        theCutTurnDrove = new Map()
        if (asked !== null) noteWhatTheCutDrove(working, [], heldBefore)
      }
      driving = false
      // The ask belongs to the drive it ended.
      asked = null
      continue
    }
    if (event.type === 'turn') {
      aDriveNamedNothing()
      // A stop-asked turn also cuts what it drove, however the provider ended it, except on a usage
      // limit, refused login or billing refusal, which wait for a reset, reopen or payment.
      const cut =
        event.state === 'interrupted' ||
        (asked !== null &&
          limitAtTurnEnd(event, entry.at) === undefined &&
          !(event.state === 'failed' && event.loginRefused === true) &&
          !(event.state === 'failed' && event.billingRefused === true))
      const wentBack = restoreTheEarlierStalls()
      const heldBefore = new Set(heldForTheBackground.keys())
      const working = cut
        ? [...open].filter(([, held]) => held.row.state === 'working').map(([piece]) => piece)
        : []
      endOfDrive(
        event.state === 'interrupted',
        entry.at,
        limitAtTurnEnd(event, entry.at),
        event.state === 'failed' && event.loginRefused === true,
        event.state === 'failed' && event.onAKey === true,
        event.state === 'failed' && event.billingRefused === true,
        aTurnIsOpen && (!cut || event.state === 'failed')
          ? failureAtTurnEnd(event, entry.ordinal)
          : undefined,
      )
      // ⚑ What this turn had not gone back to yet is still cut, by the same stall.
      cutByAnInterrupt = new Map(cut ? theTurnGoesBackTo : [])
      for (const piece of cut ? [...wentBack, ...working] : []) {
        const row = open.get(piece)?.row
        if (row?.state === 'stalled' && row.stalledAt !== null) {
          cutByAnInterrupt.set(piece, row.stalledAt)
        }
      }
      // ⚑ And what it was driving, for a next turn whose words asked for this stop.
      noteWhatTheCutDrove(working, cut ? wentBack : [], heldBefore)
      aTurnIsOpen = false
      aPersonOpenedThisTurnFor = null
      driving = false
      theTurnNames = null
      theTurnGoesBackTo = new Map()
      // Cleared whether or not anything used it, so it never names the author of the next turn.
      asked = null
      continue
    }
    if (event.type === 'status' && (event.state === 'ended' || event.state === 'errored')) {
      // A stop is no stall cause of its own: the turn it cut already wrote its turn row. Older
      // wakes with no turn row end here as interrupted. Background commands die with the process,
      // the schedule and queue holds survive.
      aDriveNamedNothing()
      restoreTheEarlierStalls()
      // A session ended on a refused login: the cut drive and any due wake's work stall on the
      // login.
      const onARefusedLogin = event.state === 'errored' && event.loginRefused === true
      theStopWasARefusedLogin = onARefusedLogin
      theStopWasOnAKey = onARefusedLogin && event.onAKey === true
      // ⚑ **The wake that never ran is the drive this stop cut**: what it would have driven, still
      // as its background's end left it, is driven again here and ends with it, on the login.
      if (onARefusedLogin) {
        for (const [piece, stalledAt] of stalledAsItsWakeWasDue) {
          const row = open.get(piece)?.row
          const asItsReleaseLeftIt =
            row?.state === 'stalled'
              ? row.stalledAt === stalledAt
              : row?.state === 'waiting-on-the-person-who-wrote' &&
                waitsOnWhoWroteSince.get(piece)?.at === stalledAt
          if (!asItsReleaseLeftIt) continue
          drivenAgain(piece)
          driving = true
        }
      }
      stalledAsItsWakeWasDue.clear()
      const stoppedByTheEnd = [...inTheBackground.values()]
      inTheBackground.clear()
      if (driving || aTurnIsOpen) endOfDrive(true, entry.at)
      theStopWasARefusedLogin = false
      theStopWasOnAKey = false
      backgroundMoved(
        entry.at,
        stoppedByTheEnd.length > 0
          ? { cause: 'background_stopped', by: null, stopped: stoppedByTheEnd }
          : null,
      )
      aTurnIsOpen = false
      driving = false
      theTurnNames = null
      cutByAnInterrupt = new Map()
      theCutTurnDrove = new Map()
      theTurnGoesBackTo = new Map()
      asked = null
      continue
    }
    if (event.type === 'replaced_by') {
      // Replaced and never reopened: every open piece stalls could_not_be_reopened.
      nothingWillDriveIt(entry.at)
      for (const [piece, held] of [...open]) {
        if (TASK_IS_OPEN[held.row.state]) stall(piece, 'could_not_be_reopened', entry.at)
      }
      continue
    }
    if (event.type === 'background_work') {
      // The level replaces; an ending row removes one.
      if (event.running !== undefined) {
        inTheBackground.clear()
        for (const one of event.running) {
          inTheBackground.set(one.id, one.description ?? one.kind ?? one.id)
        }
      }
      if (event.ended !== undefined) inTheBackground.delete(event.ended.id)
      backgroundMoved(entry.at)
      continue
    }
    if (event.type === 'scheduled_work') {
      // A row that states no level (a scheduling call's receipt) moves nothing held on the level.
      if (event.jobs === undefined) continue
      scheduled.clear()
      for (const job of event.jobs) {
        scheduled.set(job.id, `a scheduled wake-up${job.schedule ? ` (${job.schedule})` : ''}`)
      }
      backgroundMoved(entry.at)
      continue
    }
    if (event.type === 'reopened') {
      stalledAsItsWakeWasDue.clear()
      restoreTheEarlierStalls()
      // Mark login stalls reopened, after restoring gone-back stalls so restored ones are marked
      // too.
      reopenedSinceItsLoginWasRefused = true
      for (const [piece, held] of [...open]) {
        if (held.row.state !== 'stalled' || held.row.stoppedOnALogin === undefined) continue
        rewrite(piece, held, {
          ...held.row,
          stoppedOnALogin: { ...held.row.stoppedOnALogin, reopened: true },
        })
      }
      aTurnIsOpen = false
      driving = false
      theTurnNames = null
      cutByAnInterrupt = new Map()
      theCutTurnDrove = new Map()
      theTurnGoesBackTo = new Map()
      // A drive the last life never judged drives nothing now.
      aDriveWaitsForItsTurn = false
    }
    if (event.type === 'status') {
      // Idle with a drive and no turn open ends a wake in ledgers written before wakes had their
      // own turn row; a permission card mid-wake is still that wake.
      if (event.state === 'idle') {
        if (driving && !aTurnIsOpen) {
          aDriveNamedNothing()
          // ⚑ A wake that was asked to stop is a cut drive, for words that asked for the stop.
          const heldBefore = new Set(heldForTheBackground.keys())
          const working = [...open]
            .filter(([, held]) => held.row.state === 'working')
            .map(([piece]) => piece)
          endOfDrive(false, entry.at)
          theCutTurnDrove = new Map()
          if (asked !== null) noteWhatTheCutDrove(working, [], heldBefore)
          asked = null
        }
        driving = false
      }
      // Claude writes status working before the turn's user_turn; with no turn open, the drive
      // waits for that row to say which piece it drives.
      if (event.state === 'working') {
        if (!aTurnIsOpen) {
          aDriveWaitsForItsTurn = true
          pendingDriveAt = entry.at
          pendingDriveOrder = changeOrder
        }
        driving = true
      }
      if (event.state === 'working') stalledAsItsWakeWasDue.clear()
    }
  }

  // Copies: what follows reads the fold as ended here, which a later row may not.
  options.keep?.({
    rows: [...rows],
    changeTimes: new Map(changeTimes),
    changeAt,
    changeOrder,
    sourceOrdinal,
    open: new Map(open),
    indexOfPiece: new Map(indexOfPiece),
    byMessage: new Map(byMessage),
    travelled: new Set(travelled),
    asked,
    whoseWordsDroveItLast: new Map(whoseWordsDroveItLast),
    aPersonOpenedThisTurnFor,
    workDrivenThisTurn: new Set(workDrivenThisTurn),
    waitsOnWhoWroteSince: new Map(waitsOnWhoWroteSince),
    waitingToDriveIt: new Map(waitingToDriveIt),
    rebriefsToHold: new Set(rebriefsToHold),
    rebriefsHeld: new Map(rebriefsHeld),
    heldForTheQueue: new Map(heldForTheQueue),
    inTheBackground: new Map(inTheBackground),
    scheduled: new Map(scheduled),
    heldForTheBackground: new Map(heldForTheBackground),
    stalledAsItsWakeWasDue: new Map(stalledAsItsWakeWasDue),
    theStopWasARefusedLogin,
    theStopWasOnAKey,
    reopenedSinceItsLoginWasRefused,
    aTurnIsOpen,
    aDriveWaitsForItsTurn,
    pendingDriveAt,
    pendingDriveOrder,
    driving,
    cutByAnInterrupt: new Map(cutByAnInterrupt),
    theTurnNames: theTurnNames === null ? null : new Set(theTurnNames),
    theTurnGoesBackTo: new Map(theTurnGoesBackTo),
    theCutTurnDrove: new Map(theCutTurnDrove),
    wentBackTo: new Map(wentBackTo),
  })

  // A read between status working and its turn row sees the work driven at the drive's moment.
  if (aDriveWaitsForItsTurn) {
    changeAt = pendingDriveAt
    changeOrder = pendingDriveOrder
  }
  aDriveNamedNothing()

  for (const [piece] of heldForTheBackground) {
    const held = open.get(piece)
    if (held === undefined || held.row.state !== 'working') continue
    rows[held.index] = {
      ...held.row,
      inTheBackground: [...inTheBackground.values(), ...scheduled.values()],
    }
  }

  // Flag pieces a turn may still go back to: cut by the last interrupt and still on that stall.
  for (const [piece, cutAt] of [...cutByAnInterrupt, ...(aTurnIsOpen ? theTurnGoesBackTo : [])]) {
    const held = open.get(piece)
    if (held?.row.state !== 'stalled' || held.row.stalledAt !== cutAt) continue
    rows[held.index] = { ...held.row, aTurnMayGoBackToIt: true }
  }

  for (const [piece, { at }] of waitsOnWhoWroteSince) {
    const held = open.get(piece)
    if (held?.row.state !== 'waiting-on-the-person-who-wrote') continue
    rows[held.index] = { ...held.row, answeredAPersonAt: at }
  }

  // A piece its status line marks as waiting reads so ({@link theStateAsRead}), but only over the
  // states readsAsWaitingOnPurpose allows; a stall a person must act on still shows.
  for (const [piece, held] of open) {
    if (!readsAsWaitingOnPurpose(held.row)) continue
    rows[held.index] = asWaitingOnPurpose(held.row)
    open.set(piece, { row: rows[held.index] as PieceRow, index: held.index })
  }

  checkState(true)
  return options.trackChanges
    ? rows.map((row) => ({ ...row, lastRecordedChangeAt: changeTimes.get(row.piece)?.at ?? null }))
    : rows
}
