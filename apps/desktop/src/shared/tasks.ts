export { givenByAConversation } from './given-by-a-conversation'
import type { ActedBy } from './who-did-it'
import type { PersistedEventInfo, TranscriptEvent } from './conversation-events'
import type {
  PieceRow,
  PieceWaitingOnWhoWrote,
  StatusLine,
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
  A_WAIT_ON_PURPOSE_OUTLASTS,
  ITS_OWNER_RUNNING_AGAIN_DRIVES_IT,
} from './stalled-work'
import { aPersonsOwnWords } from './a-persons-own-words'
import { theWaitItMarks } from './wait-mark'
import { TASK_IS_OPEN } from './work-report-contracts'

export const waitsOnWhoWrote = (row: PieceRow): row is PieceWaitingOnWhoWrote =>
  row.state === 'waiting-on-the-person-who-wrote'

/**
 * 🔴 **D-016 · the seven piece events, in the order `events_work_idx` lists them** — every event type
 * that is about one piece, in its owner's ledger (R5).
 *
 * ⛔ **Three lists must say the same seven words**: this one, the partial index in `db/schema.ts`
 * and the store's piece reads — a partial index serves a query only when the query's type list
 * implies the index's. ⚑ Typed against the union, so a renamed event is a compile error here.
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

/**
 * 🔴 **The whole of S1: one conversation's ledger folded into the pieces it was given** (379 as
 * tasks; pieces since D-016).
 *
 * ⛔ **Pure, total, and ordered by the ledger it was handed.** The caller supplies the entries in
 * ordinal order — every reader in the app already does — and the fold walks them once.
 *
 * ## ⚠️ The transitions, and the guard each one needs
 *
 * ⚠️ **Stated without a COUNT** (`396`'s rule, and `398` needed it here): a list whose sentence
 * counts itself goes quietly wrong the first time anything is added to it.
 *
 *  - **`work_given`** opens the row: `waiting` when it carries a {@link WorkGivenEvent.messageId}
 *    (the owner was busy and the brief is being held), `working` when it does not (the owner was
 *    idle and the brief went straight out — or the owner took the work on itself, mid-turn, with
 *    `take_on_work`). ⛔ Two starting states because there are two branches in the delivery, not
 *    because a caller chose. ⚑ Its giver is copied as given: `null` is a person (D-016 · commit 6).
 *    ⚑ **A root has no such row, so no root is ever a row here** (D-016 · R1).
 *  - **`message_queued`** records nothing on a piece; it notes what the held words will drive when
 *    they go out (D-005a) — the piece its row names, or every open piece (D-016 · commit 6 · R4).
 *  - **`message_unqueued`** ends the wait, and only for the piece holding THAT message id — `354`'s
 *    rule that an unnamed ending may not be paired with a named beginning is why the comparison is
 *    on the string and never on position. `sent` → `working`; `cancelled` → `withdrawn`;
 *    `abandoned` → `stalled`, because the app went away before the work was ever handed over
 *    (400 — it used to be terminal, and see {@link TaskStallCause.app_restarted}). ⚑ And held work
 *    no waiting message drives any more is let go (D-005a): it stalls, or waits on the person who
 *    asked, on its turn's cause — except what the message that went out drives.
 *  - **`work_replied`** closes the row at `answered`, carrying the outcome, the summary (719) — which
 *    is also its status line, said by the owner — the resources and the person-flag off the event.
 *    ⛔ **Only for a piece this ledger still holds OPEN**, which is the whole of *"a second reply is
 *    a refusal"* expressed as a fold rather than as a check somebody has to remember: a closed piece
 *    is not in `open`, so a duplicate event lands on nothing. ⚑ It is ABOVE the turn branch on
 *    purpose — the reply is a tool call INSIDE the turn it ends, so the piece is already `answered` by
 *    the time the turn's ending arrives and the `working` guard below passes over it. **That ordering
 *    is what makes a stall mean *no reply* rather than *no reply yet*.** ⚑ And once its owner has
 *    answered every piece its open turn was started for, the turn goes back to what an interrupt cut
 *    to make room for it — provisionally ({@link cutByAnInterrupt}).
 *  - **`reply_undelivered`** moves nothing; on a row already `answered` it sets
 *    {@link PieceRow.answerReachedNobody} (`724`, R84) — the owner's own record, written after its
 *    reply, that the words reached no conversation (since `729`, R89, also when they were held and
 *    then lost). ⛔ A row no reply closed is passed over, and so is one that names no piece.
 *  - **`work_retitled`**, **`work_status_set`** and **`work_rebriefed`** set the row's title, its
 *    status line or its brief, open or ended — the newest one stands. ⛔ A row this ledger holds no
 *    piece for is passed over, and that is every line about the owner's own ROOT, which is never a
 *    row. ⚑ A new brief's own `user_turn` drives its piece again, as any turn naming it does. ⚑ **The
 *    owner's own status line, written while it runs, drives its piece** — the owner saying where it
 *    stands on that work is the owner working it; ⛔ the rest move nothing.
 *  - **`turn`** stalls a `working` piece a conversation gave, whichever way the turn ended:
 *    `completed` and `failed` carry {@link TaskStallCause.turn_ended}, `interrupted` carries
 *    {@link TaskStallCause.turn_interrupted} — and an ask to stop that preceded it rides on
 *    either as {@link PieceRow.stalledBy} (`720`, R72). ⚑ A `working` piece a person gave waits on
 *    them instead, with no cause (`waiting-on-the-person-who-asked`, D-016 · commit 6 · R3).
 *    ⚑ **F097** — and one a conversation gave waits on the person who wrote, with no cause, when a
 *    person's own words opened the turn, it ended on its own and nobody asked it to stop
 *    (`waiting-on-the-person-who-wrote`). ⚑ Unless something holds it — a waiting message that will drive it, running background work,
 *    or an earlier drive's hold this turn did not drive ({@link endOfDrive}).
 *    ⚠️ **The `working` guard is load-bearing and its absence is a real defect rather than a tidy
 *    one**: a piece queued behind a running turn sees THAT turn's ending arrive before its own
 *    brief is ever sent, so an unguarded rule would report work as undriven that had not yet been
 *    handed over. ⚑ What the turn went back to, with nothing naming it since, stands as its earlier
 *    stall instead; and an interrupted turn — or one a stop was asked of (F075) — hands what it
 *    stalled to the next turn ({@link cutByAnInterrupt}).
 *  - **`work_taken_back`** closes the row at `withdrawn` — the giver taking the work back (429).
 *    ⛔ **Only for a piece this ledger still holds OPEN**, which is `work_replied`'s sentence one
 *    verb over and is what makes *a piece is taken back once* a property of the fold rather than a
 *    check the door has to remember. ⚑ **It is the SECOND producer of that state and not the
 *    first**: `message_unqueued` with `cancelled` already reached a piece whose brief was still held,
 *    and the two are one act at that door — the take-back cancels the held brief and then writes
 *    this row, so a `waiting` piece derives `withdrawn` from whichever row the fold meets first and
 *    from the other one never.
 *  - **`work_closed`** closes the row at `closed` — the giver ending the work without a reply
 *    (D-016). ⛔ **Only for a piece this ledger still holds OPEN**, `work_taken_back`'s sentence in
 *    its own state; its door writes it before it takes back any held brief, so a `waiting` piece
 *    derives `closed` and not `withdrawn`.
 *  - **`work_restarted`** stalls each piece it NAMES that is still `waiting` or `working` at
 *    {@link TaskStallCause.app_restarted} — the launch found work nobody had finished. ⛔ It passes
 *    over a piece that is already `stalled`, which is what makes the sweep that writes it idempotent
 *    across launches without needing to remember anything; and over a piece given after it, which
 *    it cannot name. ⚑ A drive still waiting for its turn's row when the app went away drove every
 *    open piece first (D-016 · commit 6 · R4) — the launch read that named them saw it so. ⚑ What a
 *    drive had gone back to stands as its earlier stall first ({@link restoreTheEarlierStalls}).
 *  - **`user_turn`** records nothing on a piece; it opens a new turn, so it clears an older
 *    remembered ask before that different turn can end, and it drives again what its owner already
 *    holds (D-005) — since D-016 · commit 6 · R4 only the piece it names ({@link
 *    UserTurnEvent.piece}, or {@link UserTurnEvent.drives}), or every open piece when it names
 *    none. ⛔ An idle Stop has no terminal underneath it, and without this boundary its actor could
 *    leak onto a later cancellation (491). ⚑ It notes what the turn was started for, and what the
 *    last interrupt cut that it does not name ({@link cutByAnInterrupt}). ⚑ A turn whose words asked
 *    for that interrupt drives what the cut turn was driving, at once and as its own
 *    ({@link UserTurnEvent.askedForTheStop}). ⚑ **F097** — and whose words drove each piece it
 *    drives, which a wake after it keeps ({@link whoseWordsDroveItLast}).
 *  - **`user_decision`** records nothing and moves nothing; a `cancel` remembers WHO pressed it,
 *    for the `turn` ending underneath it (494). ⛔ **Every other outcome is passed over** — they
 *    answer a request rather than stopping a turn. ⚑ It is the same branch shape as the one below
 *    it and the same field, which is what makes *the last ask wins* one rule rather than two.
 *  - **`work_interrupted`** records nothing and moves nothing; it remembers WHO asked, for the
 *    `turn` ending underneath it (484). ⛔ **Not a transition** — the ask is not what stalls the
 *    work, the ending is — and it is cleared by that ending whether or not anything used it, or by
 *    a later `user_turn` when no such ending belonged to the ask.
 *  - **`request_routed`** records nothing and moves nothing; it only remembers which question ids
 *    were the PARENT's to answer, which is what the branch below needs and cannot get from its own
 *    event.
 *  - **`request_stranded`** sets {@link PieceRow.questionLostAtRestart} on everything still open, for
 *    a question that had travelled, and changes no state. ⚑ **The one branch here that is not a transition**, which is the shape
 *    `deriveRoutedRequests` already carries for `request_escalated`: *has this ended?* and *was
 *    something lost underneath it?* are two questions, and one vocabulary answering both is how a
 *    word comes to imply something nobody said.
 *  - **`status`** — `working` and `idle` start and end a drive (D-013); a drive asked to stop is
 *    carried on by the next turn whose words asked for that stop ({@link theCutTurnDrove}), as a
 *    `turn` a stop cut is. ⚑ A `working` with no turn
 *    open leaves what it drives to the turn's row (D-016 · commit 6 · R4): a drive that ends, or a
 *    read that stops, before any such row came drove every open piece. ⛔ **A terminal one
 *    (`ended` | `errored`) is no cause of its own** (D-016c, `05`): the open turn's own row, which
 *    `close()` and a fatal error write first, has decided what it drove — a background wake's too,
 *    since F080 (`startedBy`); a wake in a ledger written before, which has no such row, is ended
 *    here as an interrupted turn ({@link endOfDrive}); and the background commands die with the
 *    process while the schedule does not ({@link backgroundMoved}). ⚑ What a drive had gone back to stands as its
 *    earlier stall first ({@link restoreTheEarlierStalls}).
 *    ⚑ So a piece stalls on a turn's cause and never on a stop. ⚠️ It closed them until `400`
 *    (HO-018 §2.3), and stalled them `conversation_ended` until D-016c.
 *    ⛔ **A stream that FAILED under the host is a stop this fold is not told about**: the host
 *    writes a fatal `error`, which no branch here reads, and the adapter's own `turn` and terminal
 *    `status` go into a queue that has already failed. What its owner was driving reads `working`
 *    until a row moves it — the end of its owner's next drive, or the next launch's
 *    `work_restarted`.
 *  - **nothing else.** Every other event type is passed over, which is why a fold over a 27,000-row
 *    conversation costs one comparison per row.
 *
 * ## ⛔ Why a crashed `message_queued` cannot be answered here
 *
 * ⚠️ **A ledger holding `message_queued` with no ending is BYTE-IDENTICAL in the two cases that
 * matter** — the app is live and holding the message, and the app died holding it (`354` measured
 * both, and measured that the next launch wrote no ending either). ⛔ **So no function over the
 * ledger alone can tell them apart, and this one must not try.** A dangling held message derives to
 * `waiting`, truthfully, and the repair belongs where the difference is knowable: at startup, in
 * `SessionStore.settleStrandedMessages`, which writes the ending the crash could not. ⚑ **`400` is
 * the same sentence one case over**: a piece whose brief HAD been sent leaves a ledger that is
 * byte-identical for an owner still thinking and an owner whose app was killed, so
 * `SessionStore.settleRestartedWork` writes that difference down too, at the one moment nothing is
 * running.
 */
export function derivePieces(
  owner: string,
  entries: Iterable<PersistedEventInfo>,
  /**
   * 🔴 **D-013 · does this conversation's provider wake it when its background work ends?** — the
   * provider's own `backgroundWake` capability, read by the store. ⚑ Claude does (a backgrounded
   * command's notification, a scheduled job firing); Codex does not (`275`, measured: a background
   * terminal's end reaches no model), so its background work holds nothing.
   */
  options: {
    readonly trackChanges?: boolean
    readonly checkState?: (state: readonly unknown[], complete?: boolean) => void
    /** The source ordinal of each observed stall, kept outside the public piece row. */
    readonly onStall?: (piece: string, ordinal: number) => void
    readonly backgroundWakesIt?: boolean
    /** ⚑ **F076** — this conversation's provider, for whose login a refusal names ({@link StoppedOnALogin.provider}). */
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
  // ⚠️ **Mutable state per open piece, folded down at the end.** A `PieceRow` is `readonly` because a
  // caller must not be able to edit a derivation; the fold keeps its own boxes.
  const open = new Map<string, { row: PieceRow; index: number }>(from?.open)
  // ⚑ **724 · where each piece's row is, open or not** — `reply_undelivered` lands AFTER the reply
  // that closed the piece, and a line about a title or a status can land on an ended one, so `open`
  // has already let it go.
  const indexOfPiece = new Map<string, number>(from?.indexOfPiece)
  const byMessage = new Map<string, string>(from?.byMessage)
  const rebriefsToHold = new Set<string>(from?.rebriefsToHold)
  const rebriefsHeld = new Map<string, string>(from?.rebriefsHeld)
  /** Ends a piece's wait on purpose: a follow-up naming it, or a new brief reaching its holder. */
  const endTheWaitOf = (piece: string): void => {
    const index = indexOfPiece.get(piece) ?? -1
    const held = rows[index]
    if (held?.statusLine?.waiting !== true) return
    const next: PieceRow = { ...held, statusLine: withoutTheWait(held.statusLine) }
    noteChange(held, next)
    rows[index] = next
    if (open.has(piece)) open.set(piece, { row: next, index })
  }
  // ⚑ **Which of this conversation's questions were the PARENT's to answer** (400) — see
  // {@link PieceRow.questionLostAtRestart}. ⛔ Ids only: what became of each one is
  // `deriveRoutedRequests`' answer and this fold must not grow a second opinion about it.
  const travelled = new Set<string>(from?.travelled)
  /**
   * 🔴 **484/491 · the ask the current turn ending belongs to, and nothing further back.**
   *
   * ⛔ **Consumed by the `turn` row it precedes, or discarded when a later `user_turn` opens.**
   * Those are the terminal and opener boundaries that keep it a fact about one turn rather than a
   * name that leaks forward. ⚠️ **The clearing is the load-bearing half**: a permission answered
   * `cancel` ends its turn `interrupted` — in the provider's own word since 709, unless the stream
   * then dies and the latch makes it this app's marked word (`720`, R71) — with NO
   * `work_interrupted` row at all,
   * so an idle ask left standing across the new turn would put a person's name on a cancellation
   * they never touched — which is `222`'s false sentence arriving through a different door.
   *
   * ⚑ **The LAST ask wins**, which is `howWorkStopped`'s own rule in this fold's currency: a person
   * stopping a turn an agent already asked about is named as the person.
   *
   * ⛔ **494 · TWO producers write into this box now**, and the sentence above is why that is safe
   * rather than ambiguous: whichever row the fold met last is the ask the ending belongs to.
   * ⚠️ The clearing paragraph's example moved with it — a permission answered `cancel` now writes
   * its own actor here, so what an idle ask must not cross into is a LATER turn, not this one.
   */
  let asked: Pick<AskToStop, 'by' | 'asker'> | null = from?.asked ?? null
  /** Whose words last drove each piece; notes preserve the author behind an existing person wait. */
  const whoseWordsDroveItLast = new Map<string, boolean>(from?.whoseWordsDroveItLast)
  let aPersonOpenedThisTurnFor = from?.aPersonOpenedThisTurnFor ?? null
  const workDrivenThisTurn = new Set(from?.workDrivenThisTurn)
  /** ⚑ **F097** — a person's own words last drove this piece ({@link whoseWordsDroveItLast}). */
  const aPersonOpenedItFor = (piece: string): boolean => whoseWordsDroveItLast.get(piece) === true
  /**
   * ⚑ **F097** — the ending each piece waiting on the person who wrote went to wait from: its moment
   * ({@link PieceRow.answeredAPersonAt}) and its cause, for a reply held for it ({@link aReplyIsHeldFor}).
   */
  const waitsOnWhoWroteSince = new Map(from?.waitsOnWhoWroteSince)

  // ⚠️ **`carried` is what the REPLY brings and nothing else ever passes** — every other transition
  // moves a state and touches no field the agent authored. ⛔ Written as an explicit parameter
  // rather than as a mutation after the call, so a transition that forgot to clear it is a compile
  // error at the call site instead of a row that inherits another event's outcome.
  //
  // 🔴 **`stalledBecause` is CLEARED here and set nowhere but {@link stall}** (400). That is what
  // makes *"non-null if and only if the state is `stalled`"* a property of the code rather than a
  // sentence in a docblock: this function cannot write the state and the cause independently.
  const settle = (
    piece: string,
    state: Exclude<TaskState, 'stalled'>,
    at: number,
    /** 🔴 **D-025 · whose act the row is** — {@link PieceRow.endedBy}: `null` when it names nobody. */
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
    // ⛔ **The ending is stamped only for a state the table calls closed.** `stalled` is open, so it
    // carries no `endedAt` — see {@link PieceRow.endedAt}.
    const endedAt = TASK_IS_OPEN[state] ? held.row.endedAt : at
    // ⚑ **D-025 · and whose act it was, by the same rule** — the moment and the actor come off one
    // row, so they are stamped, and kept, together.
    const endedBy = TASK_IS_OPEN[state] ? held.row.endedBy : by
    const next: PieceRow = {
      ...(TASK_IS_OPEN[state] ? held.row : withProviderFailure(held.row, null)),
      ...(carried ?? {}),
      // ⚑ **D-025 · above `state`, and not beside `endedAt`**: `400` anchors the three lines from
      // `state,` to `stalledBecause: null,`, and a line among them would change their bytes.
      endedBy,
      ...(actor === undefined || TASK_IS_OPEN[state] ? {} : { endedByActor: actor }),
      state,
      endedAt,
      stalledBecause: null,
      // ⚑ **484 · cleared with the cause, because they are one fact written in three fields.**
      // {@link PieceRow.stalledBecause}'s own rule — *the fold cannot write the state and the cause
      // independently* — extended to the moment and the actor, so a `working` row can never carry
      // *who stopped it* from a stall it has since come back from.
      stalledAt: null,
      stalledBy: null,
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
   * 🔴 **The only way into `stalled`, and it cannot be taken without saying what was observed**
   * (400).
   *
   * ⛔ **`stalled` is OPEN**, so nothing is stamped and nothing leaves `open` — the piece is still
   * somebody's to finish and a later reply or a later turn still reaches it.
   */
  const stall = (
    piece: string,
    cause: TaskStallCause,
    at: number,
    /** ⚑ **D-005a** — the ask of the turn that ended, for a stall written after it ({@link heldForTheQueue}). */
    by: PieceRow['stalledBy'] = asked,
    /** ⚑ What was running in the background for it and stopped — {@link PieceRow.stoppedInTheBackground}. */
    stopped: readonly string[] = [],
    /** ⚑ **F074** — the usage limit its turn ended on — {@link PieceRow.stoppedOnALimit}. */
    limit?: StoppedOnALimit,
    /** ⚑ **F076** — an earlier login stall this one restores — {@link PieceRow.stoppedOnALogin}. */
    login?: StoppedOnALogin,
  ): void => {
    const held = open.get(piece)
    if (held === undefined) return
    // ⚑ **D-017 · R10 — `could_not_be_reopened` is final** (its own note): a row written after the
    // `replaced_by` — the message that carried the work, ended as what it held was handed on — does
    // not re-word it.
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
      // ⚑ **F074** — handed only with `provider_limited`, by the turn that ended on the limit.
      ...(limit === undefined ? {} : { stoppedOnALimit: limit }),
      // ⚑ **F076** — handed only with `login_refused`, by the drive that failed on the login; and
      // reopened when a `reopened` row has come since.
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
      // 🔴 **484 · who asked is carried only where a TURN's ask can reach** — and since `720` (R72)
      // that is both turn causes: {@link AN_ASK_RIDES_ON}. ⛔ A launch sweep, a message the app
      // never sent and a replacement have no turn ending for an ask to precede, and a `by` on any
      // of them would be this fold guessing at an author the ledger does not record.
      stalledBy: AN_ASK_RIDES_ON[cause] ? by : null,
    }
    noteChange(held.row, next)
    rows[held.index] = next
    open.set(piece, { row: next, index: held.index })
    options.onStall?.(piece, sourceOrdinal)
  }

  /**
   * 🔴 **D-016 · commit 6 · R3 — the drive that held this piece ended with it open.** A piece
   * stalls on the drive's cause; ⚑ a piece a PERSON gave waits on them instead — no cause, no
   * notice, no band (`waiting-on-the-person-who-asked`) — where their own words opened the turn, it
   * ended on its own and nobody asked it to stop. ⚑ **F097 · and a piece a conversation
   * gave waits on the person who wrote** (`waiting-on-the-person-who-wrote`) when a person's own
   * words opened the turn, it ended on its own ({@link A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON}) and
   * nobody asked it to stop. ⚑ Every caller hands it a `working`
   * piece: the end of a drive ({@link endOfDrive}) and the holds let go after one
   * ({@link nothingWillDriveIt}, {@link backgroundMoved}, and the queue's own per piece).
   */
  const endedWithItOpen = (
    piece: string,
    cause: TaskStallCause,
    at: number,
    by: PieceRow['stalledBy'] = asked,
    stopped: readonly string[] = [],
    limit?: StoppedOnALimit,
    login?: StoppedOnALogin,
    /**
     * ⚑ **F097** — a person's own words opened the turn this is the end of, for this piece: the
     * drive's own, or what a hold kept of the drive whose ending it put off.
     */
    aPersonWroteIt = aPersonOpenedItFor(piece),
    /** ⚑ **F097** — since when it waited on that person, when a reply held for it is let go. */
    since?: number,
  ): void => {
    const held = open.get(piece)
    if (held === undefined) return
    if (
      held.row.giver !== null &&
      aPersonWroteIt &&
      by === null &&
      A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON[cause]
    ) {
      const waits: PieceRow = {
        ...held.row,
        state: 'waiting-on-the-person-who-wrote',
        endedAt: null,
        stalledBecause: null,
        stalledAt: null,
        stalledBy: null,
      }
      noteChange(held.row, waits)
      rows[held.index] = waits
      open.set(piece, { row: waits, index: held.index })
      waitsOnWhoWroteSince.set(piece, { at: since ?? at, cause })
      return
    }
    // ⚑ A piece a person gave waits on them only where they asked in the turn that ended: their own
    // words opened it, it ended on its own, and nobody asked it to stop. ⛔ Otherwise it stopped,
    // with its cause, and nothing says the person owes it anything.
    if (
      held.row.giver !== null ||
      !aPersonWroteIt ||
      by !== null ||
      !A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON[cause]
    ) {
      stall(piece, cause, at, by, stopped, limit, login)
      return
    }
    const next: PieceRow = {
      ...held.row,
      state: 'waiting-on-the-person-who-asked',
      endedAt: null,
      stalledBecause: null,
      stalledAt: null,
      stalledBy: null,
    }
    noteChange(held.row, next)
    rows[held.index] = next
    open.set(piece, { row: next, index: held.index })
  }

  /**
   * 🔴 **D-005a · F019 — the messages waiting in this conversation's OWN queue**, by id.
   *
   * ⚑ Measured by BroBot (F019's fix check, 2026-09-27, task #25): both helpers answered while their
   * owner was mid-turn, so their answers waited in its queue. Its turn ended with no helper work
   * open, the fold stalled its work, and the giver was told *"not being worked on"* about 10 s before
   * those answers started the owner's next turn. ⛔ **A message waiting here IS something driving
   * the work**: it starts the next turn when it goes out.
   *
   * ⚠️ An unnamed row (written before messages had names, `354`) pairs with nothing and is not
   * counted: counted, it could never leave, and the work would never stall.
   *
   * 🔴 **D-016 · commit 6 · R4 — each one maps to what it will drive** when it goes out
   * ({@link theDriveOf}): the one piece its row names, or `null` — every open piece, as every row
   * written before commit 6 does. ⚑ So work is held only for a message that will drive it.
   */
  const waitingToDriveIt = new Map(from?.waitingToDriveIt)
  const aWaitingMessageDrives = (piece: string, preservesPersonWait = false): boolean =>
    [...waitingToDriveIt.values()].some(
      ({ target, note }) =>
        (!preservesPersonWait || !note) && (target === null || target === piece),
    )
  /**
   * 🔴 **D-005a · work a turn ended on while something waited to drive it** — what that turn's end
   * would have written (a stall, or since D-016 · commit 6 the wait on the person who asked), kept so
   * that it is still written if no waiting message that drives it goes out (HO-018 §2.1: *nobody
   * waits forever in silence*). The row reads `working` meanwhile.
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
   * 🔴 **D-013 · the background work this conversation's provider reports running** — ids to what
   * each is (`background_work`'s level, less what it says ENDED) and the wake-ups it has scheduled
   * (`scheduled_work`'s level). Levels REPLACE, never merge (`247`).
   */
  const inTheBackground = new Map<string, string>(from?.inTheBackground)
  const scheduled = new Map<string, string>(from?.scheduled)
  const backgroundWakesIt = options.backgroundWakesIt === true
  /** ⚑ **D-013 · a drive ended on these while waking background work ran** — see {@link PieceRow.inTheBackground}. */
  const heldForTheBackground = new Map(from?.heldForTheBackground)
  /**
   * ⚑ **F076 — work its held background stalled as that work finished, while the provider's wake
   * was still to come** ({@link backgroundWakesIt}), by when: the wake's drive judges it again — and
   * a session a refused login ends before that wake ran stalls it on the login instead. ⚑ **F097** —
   * work that release left waiting on the person who wrote, too, by the same moment.
   */
  const stalledAsItsWakeWasDue = new Map<string, number>(from?.stalledAsItsWakeWasDue)
  /**
   * ⚑ **F076 — the stop being read ended the session on a refused login** — set around the stop
   * arm's own {@link endOfDrive}, so the drive it cut stalls `login_refused` rather than
   * `turn_interrupted`.
   */
  let theStopWasARefusedLogin = from?.theStopWasARefusedLogin ?? false
  /** ⚑ …and that login was an API key a person saved (`onAKey` on the stop's `status`). */
  let theStopWasOnAKey = from?.theStopWasOnAKey ?? false
  /**
   * ⚑ **F076 — a `reopened` row since the last refused login** — so a stall written after the
   * reopen (a hold let go later, a stall put back) says it was reopened.
   */
  let reopenedSinceItsLoginWasRefused = from?.reopenedSinceItsLoginWasRefused ?? false
  /** ⚑ **D-013 · a turn is open** (a received message opened it, and its `turn` has not closed it). */
  let aTurnIsOpen = from?.aTurnIsOpen ?? false
  /**
   * 🔴 **D-016 · commit 6 · R4 — a drive began (`status: working` with no turn open) and its turn's
   * row has not come**: that row says what it drives. ⚑ Until it comes — and for a wake, which no
   * message opens — the drive is every open piece's, as a `status: working` was before per-piece driving:
   * a stall notice asked at this row must not tell a giver *"not being worked on"* about work the
   * coming turn drives. ⚑ Resolved by {@link aDriveNamedNothing} wherever the drive's end is judged,
   * and at the end of the read.
   */
  let aDriveWaitsForItsTurn = from?.aDriveWaitsForItsTurn ?? false
  let pendingDriveAt = from?.pendingDriveAt ?? 0
  let pendingDriveOrder = from?.pendingDriveOrder ?? 0
  /**
   * ⚑ **D-013 · the provider is running and no `turn` has ended the drive yet** — set by `working`,
   * cleared by a `turn` or a stop. ⚑ A background wake ends on its own `turn` row since F080
   * (`startedBy`); in a ledger written before, it went idle again, or was stopped, with no turn.
   */
  let driving = from?.driving ?? false
  /**
   * 🔴 **The work an interrupt cut, and the turn it made room for** — measured: an interrupt made
   * room for another piece's brief, and its owner answered that piece and went back, in the same
   * turn, to the work the interrupt had stopped — which read stalled until its own reply, and
   * refused every give to its owner meanwhile.
   *
   *  - {@link cutByAnInterrupt} — what an interrupted turn stalled, each by the moment of that stall,
   *    handed to the next turn. ⚑ **F075** — and what a turn a stop was asked of stalled, when its
   *    provider ended it otherwise (`completed`, or `failed` short of a usage limit or a refused
   *    login).
   *  - {@link theTurnNames} — the pieces that turn was started for, when its row named each of them;
   *    `null` when it named none, which drove every open piece already.
   *  - {@link theTurnGoesBackTo} — what the interrupt cut and that turn does not name. ⛔ Only a
   *    piece still standing on the stall the interrupt made is gone back to.
   *
   * ⚑ **Once its owner has answered every piece it was started for and the turn goes on, it goes
   * back to those** ({@link goBackToWhatTheInterruptCut}) — ⚠️ provisionally ({@link wentBackTo}): at
   * the turn's end, one nothing named since stands as its earlier stall, cause, moment and ask whole
   * ({@link restoreTheEarlierStalls}) — ⛔ never a new `turn_ended`, and never held for the
   * background.
   */
  let cutByAnInterrupt = new Map<string, number>(from?.cutByAnInterrupt)
  let theTurnNames = from?.theTurnNames ? new Set(from.theTurnNames) : null
  let theTurnGoesBackTo = new Map<string, number>(from?.theTurnGoesBackTo)
  /**
   * ⚑ **What a drive a stop cut was driving, as the cut left each piece** — stalled at a moment
   * (and whether that drive had only gone back to it), waiting on the person who gave it, or held
   * for the background — for a next turn whose words asked for that stop
   * ({@link UserTurnEvent.askedForTheStop}): it carries on with them, as the cut drive did.
   */
  let theCutTurnDrove = new Map<string, AsTheCutLeftIt>(from?.theCutTurnDrove)
  const wentBackTo = new Map(from?.wentBackTo)
  /**
   * ⚑ **D-005a** — nothing will go out of the queue (the conversation was replaced): write what each
   * held piece's drive ended as, now.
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
   * ⚑ **F097 · a person's own words, held while their conversation is busy, are their reply** — so
   * each piece waiting on the person who wrote that those words will drive (`target`, or every piece
   * when they name none) is `working` again, held for the queue with the ending it waited from
   * (D-005a): the words going out drive it, and their being taken back leaves it waiting on that
   * person again, since the moment it first did. ⛔ Until then the person's list and count would ask
   * them for a reply they already wrote.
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
      const driven: PieceRow = { ...held.row, state: 'working' }
      noteChange(held.row, driven)
      rows[held.index] = driven
      open.set(piece, { row: driven, index: held.index })
    }
  }

  /**
   * 🔴 **D-013 · the background moved** — and when nothing waking is left, the work it held stalls
   * (*"it stalls only if that ends with no reply"*). ⚠️ The provider's wake, if one comes, starts a
   * drive ({@link drivenAgain}) and its end is judged again by {@link endOfDrive}.
   */
  const backgroundMoved = (
    at: number,
    /**
     * ⚑ **What a conversation's END stopped**, and the cause its producer named for it — handed in,
     * so this helper names no cause of its own: the work held on it stalls on that, never on its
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
      // ⚑ **D-016 · commit 6 · R4 — a message queued since, that will drive it, holds it now**, as
      // it would have held it at its drive's end: a drive that named another piece left this hold
      // standing ({@link drivenAgain}), and a message waiting IS something driving the work.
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
        // ⚑ **F076** — finished, not stopped, on a provider whose wake comes next.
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
    // ⚑ **D-005a** — and what its queue was holding for it has driven it: nothing is owed.
    // ⚑ **D-013** — nor what the background held: the drive that ends next decides again.
    if (target === null) {
      for (const holds of [heldForTheQueue, heldForTheBackground]) {
        for (const [piece, held] of holds) {
          if (!preservesPersonWait || !holdsAPersonReply(piece, held)) holds.delete(piece)
        }
      }
    } else {
      for (const holds of [heldForTheQueue, heldForTheBackground]) {
        if (!preservesPersonWait || !holdsAPersonReply(target, holds.get(target)))
          holds.delete(target)
      }
    }
    for (const [piece, held] of [...open]) {
      if (target !== null && piece !== target) continue
      if (aTurnIsOpen && !preservesPersonWait) workDrivenThisTurn.add(piece)
      // Notes leave the person wait in place; substantive drives clear it.
      if (held.row.state === 'waiting-on-the-person-who-wrote') {
        if (preservesPersonWait) continue
        const driven: PieceRow = { ...held.row, state: 'working' }
        noteChange(held.row, driven)
        rows[held.index] = driven
        open.set(piece, { row: driven, index: held.index })
        continue
      }
      const cause = held.row.stalledBecause
      // ⚑ **D-016 · commit 6 · R3** — a piece a person gave that waits on them is driven as a stall
      // its owner running again ends is; neither leaves any other state.
      if (held.row.state !== 'waiting-on-the-person-who-asked') {
        if (held.row.state !== 'stalled' || cause === null) continue
        if (!ITS_OWNER_RUNNING_AGAIN_DRIVES_IT[cause]) continue
      }
      const next: PieceRow = {
        ...held.row,
        state: 'working',
        stalledBecause: null,
        stalledAt: null,
        stalledBy: null,
      }
      noteChange(held.row, next)
      rows[held.index] = next
      open.set(piece, { row: next, index: held.index })
    }
  }

  /**
   * ⚑ **D-016 · commit 6 · R4 — the drive that began with no turn open is judged, or the read ends,
   * and no turn's row said what it drives**: it drove every open piece
   * ({@link aDriveWaitsForItsTurn}).
   */
  const aDriveNamedNothing = (): void => {
    if (!aDriveWaitsForItsTurn) return
    aDriveWaitsForItsTurn = false
    drivenAgain(null)
  }

  /**
   * ⛔ **A note on every open piece, and never a transition** (400) — see
   * {@link PieceRow.questionLostAtRestart}.
   *
   * ⚠️ **Every OPEN one, because the ROUTING rows do not name a piece.** A conversation asks its
   * parent a question while it is doing work; which of the pieces it holds a MODEL-raised question
   * was about is not a fact the ledger contains, and inventing an attribution would be worse than
   * saying it of all the work that was in flight.
   *
   * 🔴 **`437` made that conditional, and this fold has not caught up.** {@link QuestionAskedEvent}
   * carries a `piece`, so a question raised through `ask_question` IS attributable — and this branch
   * still marks every open piece, because it matches on `travelled`, which holds ids and not
   * subjects. ⛔ **Stated rather than quietly narrowed**: making it exact would mean reading a
   * second event type here to learn one id's subject, and `400`'s rule is that this fold keeps no
   * second opinion about a question. ⚠️ **A finding for whoever needs the precision**, not a defect
   * — the flag is deliberately generous and says so.
   *
   * ⚑ **474 took the precision somewhere else rather than narrowing this** (`463` F4). {@link
   * workNamed} resolves `question_asked.piece` for the readers that ASK about one question, so a
   * person's queue and the transcript name the work exactly — and this flag goes on being generous,
   * because it answers a different question: *which of this conversation's work lost a question at
   * a restart*, of which the ledger records the ids and not the subjects. ⛔ Widening it here would
   * still be a second opinion, and `400`'s rule still holds.
   */
  const noteTheLostQuestion = (requestId: string): void => {
    if (!travelled.has(requestId)) return
    for (const [piece, held] of [...open]) {
      if (held.row.questionLostAtRestart) continue
      const next: PieceRow = { ...held.row, questionLostAtRestart: true }
      noteChange(held.row, next)
      rows[held.index] = next
      open.set(piece, { row: next, index: held.index })
    }
  }

  /**
   * 🔴 **D-013 · a drive ENDED — a turn, or a background wake (its own turn since F080)** (and D-016c: a
   * stop that cut either) — and what each piece of work still `working` becomes: held for the queue
   * (D-005a) when a waiting message will drive it (per piece since D-016 · commit 6), held for the
   * background, or ended open — stalled, or waiting on the person who asked
   * ({@link endedWithItOpen}). ⚑ ONE decision for every edge, so a wake's end and a stop's cannot be
   * judged by another rule.
   *
   * ⛔ **D-016 · commit 6 · R4 — a piece already held is not this drive's to judge.** A drive drops
   * the hold of every piece it drives ({@link drivenAgain}), so a piece still held for the queue or
   * the background was held by an earlier drive this one did not drive: its pending ending — that
   * drive's cause and ask — stands, and a drive that named another piece neither re-causes it nor
   * puts it in the second hold. ⚑ So a piece sits in one hold at most.
   */
  const endOfDrive = (
    interrupted: boolean,
    at: number,
    /** ⚑ **F074** — the usage limit the turn ended on, when its `turn` row carries one. */
    limit?: StoppedOnALimit,
    /** ⚑ **F076** — its provider refused the login the turn's conversation was started with (`loginRefused`). */
    loginRefused = false,
    /** ⚑ …and that login was an API key a person saved (`onAKey`). */
    onAKey = false,
    /** Its provider would not bill the account the turn ran on (`billingRefused`). */
    billingRefused = false,
    providerFailure?: PieceRow['providerTurnFailure'] | null,
  ): void => {
    // 🔴 **The ONE place the two TURN causes are produced** — for a `turn`, a wake and a stop
    // alike, so a wake's end is a turn's end, said the same way (`400`'s one producer per cause).
    //
    // 🔴 **`interrupted` is INCLUDED, and `393` and `398` both excluded it** (400). ⛔ Their
    // reason was that folding it here *"would report work as `said nothing` the instant somebody
    // pressed Stop"* — a complaint about the word `silent`, which is gone. ⚑ An interrupted turn
    // is nothing driving the work, said plainly, and it is exactly what criterion 4 is for; the
    // cause below is what keeps the two distinguishable.
    // ⚑ **F074 — and a turn its provider refused for its usage limit is the third**, which says so.
    const cause: TaskStallCause = interrupted
      ? 'turn_interrupted'
      : limit !== undefined
        ? 'provider_limited'
        : billingRefused
          ? 'billing_refused'
          : 'turn_ended'
    // ⚑ **F076 — and one that failed on a login this Mac moved on from, the fourth**: its `turn`
    // row, or the stop of the session that login ended ({@link theStopWasARefusedLogin}).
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
      if (held.row.state !== 'working') continue
      if (heldForTheQueue.has(piece) || heldForTheBackground.has(piece)) continue
      if (
        providerFailure !== undefined &&
        workDrivenThisTurn.has(piece) &&
        !(held.row.statusLine?.on && readsAsWaitingOnPurpose(held.row))
      ) {
        const next = withProviderFailure(held.row, providerFailure)
        noteChange(held.row, next)
        rows[held.index] = next
        open.set(piece, { row: next, index: held.index })
      }
      // ⚑ **F074 — a turn its provider refused for the usage limit is said at once**: what waits to
      // drive the work — a held message, a background wake — meets the same limit, and the app
      // holds its own until the reset, so its giver would hear nothing for hours.
      // ⚑ **F097** — each hold keeps whose words opened the turn, for the ending it puts off.
      // A billing refusal is said at once for the same reason: what waits meets the same refusal
      // until a person pays.
      const saidAtOnce = limit !== undefined || billingRefused
      const personWait =
        held.row.giver !== null &&
        aPersonOpenedItFor(piece) &&
        asked === null &&
        A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON[because]
      if (!saidAtOnce && aWaitingMessageDrives(piece, personWait)) {
        heldForTheQueue.set(piece, {
          cause: because,
          by: asked,
          ...(login ? { login } : {}),
          aPersonWroteIt: aPersonOpenedItFor(piece),
        })
      } else if (!saidAtOnce && backgroundWakesIt && inTheBackground.size + scheduled.size > 0) {
        heldForTheBackground.set(piece, {
          cause: because,
          by: asked,
          ...(login ? { login } : {}),
          aPersonWroteIt: aPersonOpenedItFor(piece),
        })
      } else endedWithItOpen(piece, because, at, asked, [], limit, login)
    }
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
      wentBackTo.set(piece, {
        cause: held.stalledBecause,
        at: cutAt,
        by: held.stalledBy,
        ...(held.stoppedOnALimit === undefined ? {} : { limit: held.stoppedOnALimit }),
        ...(held.stoppedOnALogin === undefined ? {} : { login: held.stoppedOnALogin }),
      })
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
          wentBackTo.set(piece, {
            cause: row.stalledBecause,
            at: how.stalledAt,
            by: row.stalledBy,
            ...(row.stoppedOnALimit === undefined ? {} : { limit: row.stoppedOnALimit }),
            ...(row.stoppedOnALogin === undefined ? {} : { login: row.stoppedOnALogin }),
          })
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
      // ⚑ **F076** — a turn of ours runs: what it drives is its own to judge.
      stalledAsItsWakeWasDue.clear()
      // 🔴 **491 · a new turn is the boundary an idle ask cannot cross.** A person's Stop
      // while nothing is running still writes `work_interrupted`, truthfully, but a later permission
      // can be cancelled without writing another ask. Keeping the idle row until that later turn's
      // terminal would name the person as the author of a cancellation they did not perform.
      //
      // ⛔ **The boundary is the durable row that OPENS the turn**, not `work_given`: a piece can
      // be given while an older turn is still running, and clearing there would erase the real
      // author of that older turn's ending. `SessionStore.appendTx` opens turns on this exact event.
      asked = null
      aTurnIsOpen = true
      workDrivenThisTurn.clear()
      // ⚑ **D-016 · commit 6 · R4** — the drive a `status: working` began is this turn's, and this
      // row says what it drives.
      aDriveWaitsForItsTurn = false
      // 🔴 **D-005 · and the turn it opens drives the work its owner already holds** (F019) — since
      // D-016 · commit 6 · R4 the piece it names, or every open piece when it names none.
      // ⚑ **D-027 · a turn that delivered several messages drives what each of them drives** — its
      // parts as the store's replay bound left them (`boundTheParts`): each an object with words.
      // ⚠️ A row whose parts none read drives every open piece, as a turn that names none does.
      const parts = event.parts ?? [event]
      // Track personal authorship for each piece that a substantive message drives.
      const aPersonsFor = aPersonOpenedTheTurnFor(parts)
      aPersonOpenedThisTurnFor = aPersonsFor
      const substantive = parts.filter((one) => !aNoteExpectsNoReply(one))
      // ⚑ **What it was started for, and what it would go back to** ({@link cutByAnInterrupt}).
      const named = parts.map(theDriveOf).filter((one): one is string => one !== null)
      const startedFor = parts.length > 0 && named.length === parts.length ? new Set(named) : null
      theTurnNames = startedFor
      // ⚑ **Words that asked for the stop carry on with what it cut** — see
      // {@link carryOnWithWhatTheCutDrove}.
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
      // ⚑ **F097** — whose words drove each piece this turn drives: the pieces its messages name,
      // every open one when one names none, and what it carries on with.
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
        stalledBecause: null,
        stalledAt: null,
        stalledBy: null,
        questionLostAtRestart: false,
        summary: null,
        answerReachedNobody: false,
        resources: [],
        needsUserAction: false,
        statusLine: null,
        // ⚑ **W4.189** — the folder its give named, as recorded with it; an older give has none.
        ...(event.givenFolder === undefined ? {} : { givenFolder: event.givenFolder }),
        ...(event.asked === undefined ? {} : { asked: event.asked }),
        // ⚑ **W4.189** — a brief that went straight out was handed over with its give.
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
      // 🔴 **D-005a** — see {@link waitingToDriveIt}.
      if (event.messageId !== undefined) {
        waitingToDriveIt.set(event.messageId, {
          target: theDriveOf(event),
          note: aNoteExpectsNoReply(event),
        })
      }
      // ⚑ **F097** — a person's own words, held, are their reply ({@link aReplyIsHeldFor}).
      if (event.messageId !== undefined && aPersonsOwnWords(event)) {
        aReplyIsHeldFor(theDriveOf(event))
      }
      continue
    }
    if (event.type === 'message_unqueued') {
      // ⛔ **An unnamed ending pairs with nothing** (`354`). A ledger written before messages had
      // names holds `message_unqueued` rows with no `messageId`, and treating `undefined` as a match
      // would close whichever piece happened to be open.
      if (event.messageId === undefined) continue
      // 🔴 **D-005a · the last message that would have driven it left without going out** — so what
      // its turn's end was holding is written now. ⚑ `sent` writes nothing: the turn it starts drives
      // what it drives ({@link drivenAgain}).
      // ⚑ **D-016 · commit 6 · R4 — per piece**: held work no waiting message drives any more is let
      // go. A message that names no piece drives every one, so a ledger written before commit 6 lets
      // go exactly as it did — all at once, when the queue empties with nothing sent.
      // 🔴 **D-027 · a message SENT lets go of nothing**, for work it drives or not: several go out
      // together, each ending written before the ONE turn that delivers them all, so the work the
      // first drives would be let go at the second's ending, a moment before that turn drives it.
      // ⚑ Nothing moves for a ledger written before D-027: there each `sent` is followed by its own
      // turn, and held work whose last driving message went out is that turn's.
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
          // 🔴 **648 · all THREE stall fields, because they are one fact written in three** —
          // `484`'s rule, stated at {@link PieceRow.stalledAt} (*"non-null exactly when
          // `stalledBecause` is"*) and held everywhere but here. ⛔ This branch cleared the cause
          // and left the moment and the actor standing, so a `working` row could carry *who
          // stopped it* from a stall it had come back from — the exact sentence `settle`'s own
          // comment forbids, in the one writer that is neither `settle` nor `stall`.
          // ⚠️ **Unreachable today and repaired anyway**: every path that stalls a piece also ends
          // its held message, so no fold has yet had a `stalled` row whose message then went out.
          const next: PieceRow = {
            ...held.row,
            state: 'working',
            stalledBecause: null,
            stalledAt: null,
            stalledBy: null,
            // ⚑ **W4.189** — its brief went out with this turn.
            briefHandedOver: true,
          }
          noteChange(held.row, next)
          rows[held.index] = next
          open.set(piece, { row: next, index: held.index })
        }
        continue
      }
      if (event.reason === 'cancelled') {
        // ⚑ **D-025 · the row names nobody**, whoever cancelled the held brief
        // ({@link PieceRow.endedBy}).
        settle(piece, 'withdrawn', entry.at, null)
        continue
      }
      // 🔴 **`abandoned` names what happened to the MESSAGE and no longer to the piece** (400,
      // HO-018 §2.3). ⛔ The app went away before this work was handed over — *"nothing about a quit
      // tells us the work failed"* — so the giver is told nothing is driving it and decides.
      stall(piece, 'message_never_sent', entry.at)
      continue
    }
    if (event.type === 'work_replied') {
      // ⛔ **`settle` is the whole rule and there is no second check.** A reply naming a piece this
      // ledger never opened, or one it has already closed, finds nothing in `open` and changes
      // nothing — which is the same sentence the rail refuses at the tool, arrived at from the
      // other side. ⚑ Both readings agree here BECAUSE the tool refuses first; if it ever stopped,
      // this fold would still not let a second reply overwrite the first.
      settle(event.piece, 'answered', entry.at, owner, {
        outcome: event.outcome,
        // ⚑ **719 · R70 — the words, as the agent wrote them** — see {@link PieceRow.summary}.
        summary: event.summary,
        ...(event.savedMethod === undefined ? {} : { savedMethod: event.savedMethod }),
        resources: event.resources,
        ...(event.resultDocument === undefined ? {} : { resultDocument: event.resultDocument }),
        needsUserAction: event.needsUserAction === true,
        // ⚑ **D-016 · and the piece's last status line, said by its owner** — see
        // {@link PieceRow.statusLine}.
        statusLine: { text: event.summary, by: owner, at: entry.at },
      })
      // ⚑ **…and once its owner has answered everything its open turn was started for, the turn
      // goes back to what an interrupt cut for it** — see {@link cutByAnInterrupt}.
      if (aTurnIsOpen && theTurnNames?.delete(event.piece) === true && theTurnNames.size === 0) {
        theTurnNames = null
        goBackToWhatTheInterruptCut()
      }
      continue
    }
    if (event.type === 'reply_undelivered') {
      // 🔴 **724 · R84 — the answer reached no conversation** ({@link PieceRow.answerReachedNobody}).
      // ⛔ **Only on a row the fold has ANSWERED**: the words are the reply's, and a row naming a
      // piece this ledger never opened, or one no reply closed, has none to carry — nor does a row
      // written before D-016, which names no piece.
      if (event.piece === undefined) continue
      const index = indexOfPiece.get(event.piece)
      const answered = index === undefined ? undefined : rows[index]
      if (index !== undefined && answered?.state === 'answered') {
        rows[index] = { ...answered, answerReachedNobody: true }
      }
      continue
    }
    if (event.type === 'work_taken_back' || event.type === 'work_closed') {
      // Settle only an open piece. Neither ending carries the holder's reply fields (D-025).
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
      // 🔴 **D-016 · a line about the piece, not a transition** — the newest title, status line or
      // brief stands, open or ended. ⛔ **A piece this ledger holds no row for is passed over**, and
      // that is every line about the owner's own ROOT: a root is never a row here (R1), and the store
      // reads a root's lines off the rows themselves.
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
      noteChange(held, next)
      rows[index] = next
      if (open.has(event.piece)) open.set(event.piece, { row: next, index })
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
      // ⚑ **D-016 · commit 6 · R4 — a drive the app went away in, before its turn's row came, drove
      // every open piece** — the read the launch named its pieces from ended there, and saw it so.
      aDriveNamedNothing()
      // ⚑ …and what a drive went back to stands as it was, as at every end of a drive
      // ({@link restoreTheEarlierStalls}): the stall the interrupt made, never `app_restarted`.
      restoreTheEarlierStalls()
      cutByAnInterrupt = new Map()
      theCutTurnDrove = new Map()
      theTurnGoesBackTo = new Map()
      // 🔴 **The launch found work nobody had finished** (400, criterion 14). ⛔ **The pieces it
      // NAMES, and `waiting` and `working` only**: a piece already `stalled` has already told its
      // giver that nothing is driving it, and re-stating that at every launch would put a row in the
      // ledger whose only content is *the app started again*. ⚑ That guard is also the sweep's whole
      // idempotence — after this row lands, there is nothing left for the next launch to say. ⚠️ A
      // row written before D-016 names nothing, and stalls nothing. ⚑ D-016 · commit 6 · a piece a
      // person gave that waits on them is neither, so no launch names it: it stays waiting — ⚑ and
      // so does one waiting on the person who wrote (F097).
      // ⚑ A piece held for the background names what it was waiting on: after a crash nothing ended
      // the conversation in the ledger, so the work it was running is still listed here — and the
      // launch only names a piece held on a schedule when no wake-up will run it.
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
      // ⛔ **No `because` is *the PARENT could have answered it*** — which is what this set is
      // for, one subject over: a question a parent could answer is one a stranding can lose.
      //
      // ⚠️ **611 · the sentence that stood here is FALSE** (HO-088 §2, standing rule 8.1). It read
      // *"the event carries `because` if and only if it carries `to: 'a-person'`, which `394` made
      // one fact seen twice"*. ⛔ **The *only if* half survives and the *if* half does not**: an
      // asker may now address a question to a person with nothing refused. ⚑ **The SET is still
      // right** — `questionLostAtRestart`'s own question is *could the parent have re-answered
      // it*, and the parent can answer an addressed question (`admitAnswer`) — so what moved is
      // the reason rather than the membership. ⚠️ Read off the EVENT here and not off
      // {@link WhereARequestWent}, because this fold has no derivation in hand.
      if (event.because === undefined) travelled.add(event.requestId)
      continue
    }
    if (event.type === 'request_stranded') {
      // 🔴 **Not a transition** (400) — see {@link noteTheLostQuestion}. The request's own fold
      // closes it `stranded`; this only reports, on the row a parent is already reading.
      noteTheLostQuestion(event.requestId)
      continue
    }
    if (event.type === 'user_decision') {
      // 🔴 **494 · the SECOND producer of an ask, and it is not a transition either.** ⛔ A
      // permission answered `cancel` ASKS the turn to stop on every door that offers it — except an
      // external-MCP elicitation card's, which since `736` (R97) asks nothing and whose row says so
      // (`stopsNothing`, passed over below; `720`'s R74 had it ask when its frame named the turn), and
      // `RuntimeHost.respondPermission` — its single writer — has recorded the caller since `477`.
      // ⚑ This fold was the missing half: the actor was in the ledger and nothing read it, which
      // is `484`'s own sentence recurring inside the reader `484` built.
      //
      // ⚠️ **`cancel` and no other outcome.** `allow`, `deny`, `answered` and `rejected` are
      // answers to a REQUEST; only this one is about the turn. ⛔ A branch that remembered them all
      // would name the person who allowed a tool as the author of whatever ended the turn next.
      //
      // ⛔ **Assigned whether or not it names anybody** — {@link whoCancelledIt}'s rule. A cancel
      // written before `477` carries no actor, and letting an earlier `work_interrupted` stand
      // would credit that person with a press they did not make, which is `491`'s defect exactly.
      if (event.stopsNothing === true) continue
      if (event.outcome === 'cancel') asked = whoCancelledIt(event.by)
      continue
    }
    if (event.type === 'work_interrupted') {
      // 🔴 **484 · remembered, never applied here** (HO-029 §2.1). ⛔ An ask is not a transition:
      // it moves no piece and stamps nothing, and the row that DOES stall the work is the `turn`
      // ending underneath it. ⚑ `397` put the actor on the neighbouring row precisely so a reader
      // joins the two rather than either one claiming the other's subject, and this fold is that
      // join performed once.
      //
      // ⚠️ **`agent` is present if and only if `by` is `an-agent`** — `WorkInterruptedEvent`'s own
      // rule — and it is cleared on every ask, so a person stopping a turn an agent already asked
      // about does not inherit the agent's name.
      asked = { by: event.by, asker: event.by === 'an-agent' ? (event.agent ?? null) : null }
      continue
    }
    if (event.type === 'turn' && event.startedBy === 'the-provider' && !aTurnIsOpen) {
      // 🔴 **F080 — the end of a turn the provider started by itself is a WAKE's end**, judged as
      // the `idle` below judges one written before F080 (with no `turn` row): only a wake that was
      // driving — and now told what the row says: a stop, a usage limit, a refused login. ⚑ So the
      // `idle` or the stop after it ends nothing more (`driving` is cleared here). ⚠️ A wake a
      // message joined (its `user_turn` opened a turn here) ends as that turn, in the arm below.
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
      // ⛔ **484 · the ask belongs to the drive it ended**, the `turn` arm's rule: an ask that
      // survived this wake would name its author as the stopper of the next one.
      asked = null
      continue
    }
    if (event.type === 'turn') {
      // ⚠️ **A snapshot, because {@link stall} writes to the map it is walking**, so the walk never
      // sees a row it has just changed. ⚑ **D-013 · the walk is {@link endOfDrive}'s**, which a
      // background wake's end asks too, and D-005a's queue and D-013's background hold it there.
      // ⚑ **D-016 · commit 6 · R4** — a drive whose turn's row never came drove every open piece.
      aDriveNamedNothing()
      // What this turn went back to, with nothing naming it since, stands as its earlier stall, and
      // what an interrupt cuts is handed to the next turn (see {@link cutByAnInterrupt}). A turn a
      // stop was asked of also cuts what it drove, however its provider ended it (Codex can say
      // `completed`), but not one that ended on a usage limit, a refused login or a billing
      // refusal: those wait for a reset, a reopen or a person paying, not for the next turn. Its
      // stall keeps the provider's word.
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
      // ⛔ **484 · cleared whether or not anything used it**, and the `working` guard above is why
      // it has to be here rather than inside {@link stall}: a turn that stalled nothing has still
      // ENDED, and an ask that survived it would name the author of the next one.
      asked = null
      continue
    }
    if (event.type === 'status' && (event.state === 'ended' || event.state === 'errored')) {
      // 🔴 **D-016c · a stop is no cause of its own — it ends the drive it cut, as an interrupted
      // turn does** (`05`: an agent is never dead). ⛔ It closed every open piece until `400`
      // (HO-018 §2.3) and stalled it `conversation_ended` until D-016c; no piece reads the stop
      // itself — ⚑ only what it took away: background work a piece waited on (below).
      //
      // ⚑ **A turn it cut has already decided what it drove**: `close()` and a fatal error write the
      // open turn's own `turn` row first — and, since F080, a background WAKE's too (`startedBy`,
      // the arm above). ⚠️ **A wake in a ledger written before F080 has no such row**, and no `idle`
      // ahead of this, so a stop that cut one ends it here, `interrupted` — else its work would read
      // `working` with nothing behind it until the next start. ⛔ A stream that failed under the
      // host writes no terminal `status`, and never reaches this arm (this function's docblock).
      //
      // ⚑ **The commands it ran in the background died with it, and its schedule did not** (`253`: a
      // schedule survives a resume) — so the running level goes first, and work held on it alone
      // stalls `background_stopped`, naming those commands ({@link backgroundMoved}): never *in the
      // background* about a command that is gone, and never its turn's own cause either. ⚑ Work held for its own queue stays held: a stop hands what it held
      // on to its next start (D-017 · R3), and that message drives it.
      aDriveNamedNothing()
      // ⚑ What a drive went back to stands as it was ({@link restoreTheEarlierStalls}).
      restoreTheEarlierStalls()
      // 🔴 **…and the work held on what was RUNNING stalls on what the stop did**: its background
      // work stopped with it (`background_stopped`, naming it) — never its turn's own cause, *"its
      // turn ended with this work still open"*, which reads as the agent giving up.
      // 🔴 **F076 — a session its provider ended on a refused login**: the drive it cut failed on
      // the login ({@link theStopWasARefusedLogin}), and work whose wake never got to run stalls on
      // it too — never *its turn ended*.
      const onARefusedLogin = event.state === 'errored' && event.loginRefused === true
      theStopWasARefusedLogin = onARefusedLogin
      theStopWasOnAKey = onARefusedLogin && event.onAKey === true
      // ⚑ **The wake that never ran is the drive this stop cut**: what it would have driven, still
      // as its background's end left it, is driven again here and ends with it, on the login.
      if (onARefusedLogin) {
        for (const [piece, stalledAt] of stalledAsItsWakeWasDue) {
          const row = open.get(piece)?.row
          // ⚑ **F097** — or left waiting on the person who wrote, by that same release.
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
      // ⛔ **484 · the ask belongs to the drive it ended**, the `turn` arm's rule.
      asked = null
      continue
    }
    if (event.type === 'replaced_by') {
      // ⚑ **D-017 · R10 — it can never be reopened, and a new conversation took its place**: every
      // open piece it held stalls `could_not_be_reopened` — nothing will run it again.
      nothingWillDriveIt(entry.at)
      for (const [piece, held] of [...open]) {
        if (TASK_IS_OPEN[held.row.state]) stall(piece, 'could_not_be_reopened', entry.at)
      }
      continue
    }
    if (event.type === 'background_work') {
      // 🔴 **D-013** — the level REPLACES; an ending edge takes its one row away.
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
      // ⚑ **F076 — reopened since its login was refused**, by whoever reopened it: each piece that
      // refusal stalled says so — after the stalls a drive went back to are restored, so a restored
      // one says so too — and so does one stalled later.
      reopenedSinceItsLoginWasRefused = true
      for (const [piece, held] of [...open]) {
        if (held.row.state !== 'stalled' || held.row.stoppedOnALogin === undefined) continue
        const next: PieceRow = {
          ...held.row,
          stoppedOnALogin: { ...held.row.stoppedOnALogin, reopened: true },
        }
        noteChange(held.row, next)
        rows[held.index] = next
        open.set(piece, { row: next, index: held.index })
      }
      aTurnIsOpen = false
      driving = false
      theTurnNames = null
      cutByAnInterrupt = new Map()
      theCutTurnDrove = new Map()
      theTurnGoesBackTo = new Map()
      // ⚑ **D-016 · commit 6 · R4** — a drive the last life began and never judged drives nothing
      // now.
      aDriveWaitsForItsTurn = false
    }
    if (event.type === 'status') {
      // 🔴 **D-013 · a background WAKE ends with no `turn`** (F019's second half, `P-001`): the
      // provider ran the model on its own and went idle again. ⚑ So *idle again, driving, with no
      // turn open* is the end of a drive, judged by the same {@link endOfDrive}. ⚑ **F080** — since
      // then a wake writes its own `turn` row, marked `startedBy` (the arm above), and this judges a
      // wake in a ledger written before. ⚠️ **Kept for those ledgers, and only for them**: every
      // conversation recorded before F080 holds its wakes this way and the fold reads the whole
      // ledger on every read, so without it a piece whose last drive was such a wake would read
      // `working`, with nothing behind it, until its holder's next turn.
      // ⚠️ Only `working` starts a drive, and `idle` ends one here (a stop, above): a card in the
      // middle of a wake (`waiting_permission`) is still that wake.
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
          // ⛔ **484** — the ask belongs to the drive it ended, as above.
          asked = null
        }
        driving = false
      }
      // 🔴 **D-005 · the turn's `status: working` drives again what its owner holds** — Claude writes
      // it before the turn's `user_turn`, and the owner's `status` is the row the stall notice is
      // decided on. ⚑ **D-016 · commit 6 · R4 — pending**: with no turn open, the turn's row is still
      // to say which piece it drives ({@link aDriveWaitsForItsTurn}).
      if (event.state === 'working') {
        if (!aTurnIsOpen) {
          aDriveWaitsForItsTurn = true
          pendingDriveAt = entry.at
          pendingDriveOrder = changeOrder
        }
        driving = true
      }
      // ⚑ **F076** — the wake came: its drive judges what it drives.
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

  // ⚑ **D-016 · commit 6 · R4 — a read taken between a `status: working` and its turn's row** sees
  // the work driven, as it did when that row drove every piece.
  if (aDriveWaitsForItsTurn) {
    changeAt = pendingDriveAt
    changeOrder = pendingDriveOrder
  }
  aDriveNamedNothing()

  // ⚑ **D-013 · what each held piece of work waits on in the background, as the reader sees it.**
  for (const [piece] of heldForTheBackground) {
    const held = open.get(piece)
    if (held === undefined || held.row.state !== 'working') continue
    rows[held.index] = {
      ...held.row,
      inTheBackground: [...inTheBackground.values(), ...scheduled.values()],
    }
  }

  // ⚑ **F075 — what a turn may still go back to**: cut by the last interrupt, while the turn it made
  // room for has not started, or is open and has not gone back to it — still on that same stall.
  for (const [piece, cutAt] of [...cutByAnInterrupt, ...(aTurnIsOpen ? theTurnGoesBackTo : [])]) {
    const held = open.get(piece)
    if (held?.row.state !== 'stalled' || held.row.stalledAt !== cutAt) continue
    rows[held.index] = { ...held.row, aTurnMayGoBackToIt: true }
  }

  // ⚑ **F097 — since when each piece still waiting on the person who wrote has waited** — see
  // {@link PieceRow.answeredAPersonAt}.
  for (const [piece, { at }] of waitsOnWhoWroteSince) {
    const held = open.get(piece)
    if (held?.row.state !== 'waiting-on-the-person-who-wrote') continue
    rows[held.index] = { ...held.row, answeredAPersonAt: at }
  }

  // ⚑ **A piece its status line marks as waiting reads so** ({@link theStateAsRead}): nothing
  // is owed until its wait is over, so no turn's end stalls it.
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

/**
 * A piece read as waiting on purpose: what a stall or a drive left on the row is dropped, since
 * neither is what it stands on now.
 */
function asWaitingOnPurpose(row: PieceRow): PieceRow {
  const next: { -readonly [K in keyof PieceRow]: PieceRow[K] } = {
    ...row,
    state: 'waiting-on-purpose',
    parkedOver: row.state,
    stalledBecause: null,
    stalledAt: null,
    stalledBy: null,
  }
  delete next.stoppedInTheBackground
  delete next.stoppedOnALimit
  delete next.stoppedOnALogin
  delete next.aTurnMayGoBackToIt
  delete next.answeredAPersonAt
  return next
}

/**
 * Whether a piece reads as waiting on purpose: its newest status line carries the mark, and
 * what the fold sees under it is a drive's end or a wait on a person, never a piece left with nobody
 * or a stall a person must act on ({@link A_WAIT_ON_PURPOSE_OUTLASTS}).
 */
function readsAsWaitingOnPurpose(row: PieceRow): boolean {
  if (row.statusLine?.waiting !== true) return false
  if (row.state === 'stalled') {
    return row.stalledBecause !== null && A_WAIT_ON_PURPOSE_OUTLASTS[row.stalledBecause]
  }
  return (
    row.state === 'working' ||
    row.state === 'waiting-on-the-person-who-asked' ||
    row.state === 'waiting-on-the-person-who-wrote'
  )
}

/** The state a reader is shown: `waiting-on-purpose` where the mark covers what is under it. */
export function theStateAsRead(row: PieceRow): TaskState {
  return readsAsWaitingOnPurpose(row) ? 'waiting-on-purpose' : row.state
}

/** A status line with its wait on purpose taken off, or the line as it was when it marks none. */
function withoutTheWait(line: StatusLine | null): StatusLine | null {
  if (line?.waiting !== true) return line
  return { text: line.text, by: line.by, at: line.at }
}
