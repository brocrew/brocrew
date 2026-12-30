import { errorMessage } from '@brobot2/runtime/wire-values'
import type {
  PieceRow,
  StateWork,
  TaskStallCause,
  PieceAConversationGave,
  WhatAConversationIsWaitingOn,
  WorkStallTold,
} from '../../../shared/task-contracts'
import { howItsWorkIsDrawn } from '../state-publication-inputs'
import type { HostedSession } from './hosted-session'
import { type RuntimeEvent, capabilitiesFor } from '@brobot2/runtime'
import { aServerNotReached, mayHaveArrived } from '@brobot2/runtime/remote'
import { composeWhatEachPieceIsWaitingOn } from '../../../shared/task-wait-vocabulary'
import {
  aRestartStalledIt,
  aStallItsGiverCanBeToldOf,
  ITS_OWNER_RUNNING_AGAIN_DRIVES_IT,
  toldOf,
} from '../../../shared/stalled-work'
import { aPersonsOwn } from './whose-words'
import type { StateLedger, WorkOutOf } from '../work-records'
import { undrivenWorkText, theAskNamed, workUndriven } from '../reply-rails'
import { THE_APP_ITSELF, type RuntimeEventSink, type Caller } from '../conversation-caller'
import type { SessionSlot } from './session-slot'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MailboxKind } from '../../../shared/conversation-events'
import type { FactsAQueueCarries } from '../message-records'
import type { QueueOutcome, RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import type { Startable } from './deliveries'
import type {
  Exchange,
  TranscriptAnswer,
  TranscriptAsked,
  TranscriptAuthor,
  TranscriptRead,
} from '../../../shared/last-exchange'
import { resolveConversationAddress } from '../../../shared/conversation-address'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { Provider } from '@brobot2/shared'
import { windowReadWasBusy } from '../../database'
import type { SessionStore } from '../../db/session-store'

/** What StallNotices reaches in RuntimeHost, each read only when called. */
interface StallNoticesHost {
  aReopenIsBeingDecidedFor(): ReadonlyMap<string, number>
  arrivals(): ReadonlyMap<string, Promise<void>>
  askAgainOnceItArrived(): Set<string>
  heldAsLastRead(): Map<string, ReadonlyMap<string, string>>
  launches(): { readonly closed: boolean }
  slots(): ReadonlyMap<string, SessionSlot>
  startComingAfterTheRestart(): ReadonlySet<string>
  upSince(): number
  repairingStartup(): boolean
  aTurnRunsIn(session: HostedSession): boolean
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  tellOnceItsServerIsBack(sessionId: string): void
  itIsToldNow(sessionId: string): void
  keptStopped(sessionId: string): boolean
  /** Archived, or being archived: not deleted, and not only its files. */
  itIsArchived(sessionId: string): boolean
  archivedAt(sessionId: string): number | null
  limitAccountOf(conversation: string, at: number): string | null
  now(): number
  nameByItsWork(conversation: string): string
  nameByItsWorkUnder(conversation: string, piece: string | null): string
  oneWaitReadPerAnswer(
    ledger?: (id: string) => StateLedger,
    workOut?: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn
  oneStateLedgerReadPerAnswer(): (id: string) => StateLedger
  piecesCoveredByProviderFailureNotice(holder: string): ReadonlySet<string>
  publishOurs(session: HostedSession, event: WorkStallTold): void
  queueMessage(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
  ): Promise<QueueOutcome>
  runsNow(sessionId: string): boolean
  startable(sessionId: string): Startable | null
  theExchangeShownWith(piece: PieceRow): Exchange
  theIdsItStandsFor(sessionId: string): readonly string[]
  /** Their open given work: read in the window worker when there is one, else here at once. */
  openWorkGivenBy(givers: readonly string[]): readonly PieceRow[] | Promise<readonly PieceRow[]>
  /** What each of these gave that is still open, from one read in the window worker if any. */
  openWorkOfEach(conversations: readonly string[], onBusy?: 'throw'): Promise<WorkOutOf>
  theOneInItsPlace(sessionId: string): string
  theResetItWaitsFor(provider: Provider, account: string | null): number | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatStillRunsIn(sessionId: string): string[]
  whatToCallTheConversation(conversation: string): string
}

type StallNoticesDeps = {
  readonly windowReader?: RuntimeHostDeps['windowReader']
  readonly store: Pick<
    SessionStore,
    | 'piecesGivenBy'
    | 'piecesOwnedBy'
    | 'whatTheQuitClosed'
    | 'workReportedTo'
    | 'holdersOfGivenWorkOn'
    | 'workByLabel'
    | 'lastExchange'
    | 'transcript'
    | 'recordedOne'
  >
  readonly readAgentTranscript?: RuntimeHostDeps['readAgentTranscript']
}

type HeldRead = { compare: boolean; tell: boolean }

/** Telling a giver its work stalled or moved, and the windows when a piece a conversation holds moved. */
export class StallNotices {
  /** Who held given work on a server a person removed in this run: only that starts a giver. */
  private readonly aPersonRemovedItsServer = new Set<string>()
  /** Pieces whose giver was started to hear that their server was removed, in this run. */
  private readonly startedForARemovedServer = new Set<string>()
  /** Since when a conversation's server told this app only now what happened there. */
  private readonly toldLateFrom = new Map<string, number>()
  /** Statuses in one wave share their expensive read; later statuses share the next wave. */
  private heldToRead = new Map<string, HeldRead>()
  private readingHeld: Promise<void> | undefined

  constructor(
    private readonly readDeps: () => StallNoticesDeps,
    private readonly host: StallNoticesHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): StallNoticesDeps {
    return this.readDeps()
  }

  /**
   * 🔴 **Tell whoever gave this work that nothing is driving it** (400, HO-018 §2.1 ·
   * criterion 4).
   *
   * ## ⛔ A PUSH, and the fold is what decides there is anything to push
   *
   * ⚠️ **HO-018: *"a turn that ends with the task still open is an observation, not a guess — mark
   * it `stalled` immediately, no timer, and push it to the parent."*** ⛔ The marking is
   * {@link derivePieces}, from the ledger, and it happens whether or not this method ever runs — so a
   * missed notice costs a message and never a fact. ⚑ **The push is what this adds**, and it goes to
   * {@link PieceRow.giver}: the conversation that gave the work, read off the row rather than
   * looked up, so a parent that has since been rotated or ended is simply not there to tell.
   *
   * ## ⚠️ Once per task, and the bound is honest
   *
   * ⛔ **{@link HostedSession.toldAboutStall} is a de-duplicator and nothing is ever taken out of
   * it.** *Told once per task* is a ruling (D-016c), not a property of the fold: a stalled task goes
   * back to `working` when a turn of its owner's drives it (`drivenAgain`, D-005; per piece since
   * D-016 · commit 6) or a message carrying it goes out, and a later drive can stall it again — and
   * that second episode tells nobody. ⚑ The set is
   * per-slot and in memory on purpose: it is not a record of anything, and the durable answer is the
   * row.
   *
   * ⚠️ **What a parent is therefore NOT told**: that the cause moved. A task stalled by a turn's own
   * ending and then interrupted keeps the first observation on the row and sends no second message —
   * a notice whose frequency tracked how chatty a child is would not be a fact about the work.
   * ⚑ **Nor that its holder stopped or started** (D-016c, `05`): a stop and a start move no piece, so
   * there is nothing to tell and nothing to set right — *once per piece* has no exception.
   *
   * ## 🔴 WHERE this is called STOPPED being the rule about which causes reach a parent (404)
   *
   * ⛔ **This hangs off the PUMP — a provider's own `turn` and `status` — and until `404` nothing
   * else asked the question at all.** `400` wrote the placement down as the rule, with this list:
   *
   *  - **`turn_ended` and `turn_interrupted`** arrive here, live, with the parent's slot in place.
   *  - **`app_restarted`** is written by `SessionStore.settleRestartedWork` at construction, when by
   *    definition nothing is running. There is no pump and no parent.
   *  - **`message_never_sent`** is written by {@link handOnWhatItHeld} (a handover a stop cut) and by
   *    `runFlush` through {@link publishOurs}, which is not the pump.
   *
   * ⚠️ **Two of those readings are wrong and both were measured** (`404`):
   *
   *  - ⛔ **The app closing a session DOES reach this method.** `close()` runs `handle.close()`, the
   *    adapter's `turn: interrupted` and `status: ended` come back up the stream, and `deliver`
   *    calls this on both — so a parent that is still live IS asked. `404` measured it refused, not
   *    skipped: the parent is mid-turn on the notice the interruption just produced, and
   *    `queueMessage` answered *cannot send: session is not active or a turn is in progress*.
   *    ⚑ **Since `657` that arm is a lost race and is HELD** (`queueAs`, `after-a-lost-race`), so the
   *    second notice goes out as the parent's next turn; only the *not active* half of that text
   *    still refuses.
   *  - ⛔ **`app_restarted` was not the only cause that never arrived.** `turn_ended` reaches nobody
   *    either when the parent's own conversation was closed at the moment its child's turn ended —
   *    the cause is not what decides, the parent's slot is.
   *
   * ⚑ **So the placement is no longer the rule.** {@link tellAboutWorkItGaveOut} asks the same
   * question whenever a parent becomes reachable and {@link settleTheNoticesFor} asks it as a
   * conversation ends; what a cause decides now is only the sentence, and the decision about who is
   * owed a message is {@link tellIfNobodyHasYet}'s alone.
   *
   * ⚠️ **A table restating that list was written and then removed.** It was keyed by the vocabulary
   * and read exactly right, and no mutation could kill it: every entry it would have refused is
   * already unreachable from here, so the guard carried no rule — `a-line-no-mutation-can-kill-is-
   * not-carrying-its-rule`, found by its own row surviving.
   *
   * ## 🔴 It cannot be refused, and that is why it is a third mailbox kind
   *
   * ⛔ **`'notice'`, never `'work'`** — see {@link MAILBOX_KINDS}. A parent that is busy holding a
   * work message would refuse this one under criterion 13's singleton, and the parent would never be
   * told: the criterion failing silently, exactly when the parent has the most going on. ⚠️ And
   * never `'question'` either: nothing is blocked on the answer and there is no request id to quote.
   *
   * ## ⚠️ What it does NOT do
   *
   * ⛔ **It does not decide anything about the work.** HO-018's principle is that the parent decides
   * — wait, interrupt, re-assign or end — and this method has no opinion; it delivers a sentence
   * about what was observed. ⚑ **And it never throws**: it runs from the event pump, so a delivery
   * failure escaping here would take out the stream for every session.
   *
   * 🔴 **D-033 · its one read decides the windows' push too** — every window hears, once, when a
   * piece it holds moved ({@link sayWhenItsWorkMoved}).
   */
  tellWhoeverGaveTheWork(holder: string, happened?: number): void | Promise<void> {
    if (happened !== undefined && !this.toldLateFrom.has(holder))
      this.toldLateFrom.set(holder, happened)
    return this.readWhatItHolds(holder, { compare: true, tell: true })
  }

  /** Its givers hear at once that a server was removed, those of a closed conversation too. */
  async tellOfARemovedServer(connectionId: string): Promise<void> {
    for (const holder of this.deps.store.holdersOfGivenWorkOn(connectionId)) {
      this.aPersonRemovedItsServer.add(holder)
      await this.tellWhoeverGaveTheWork(holder)
      // A server can have held a lot of work: other things go on between two of its conversations.
      await new Promise((next) => setImmediate(next))
    }
  }

  /**
   * 🔴 **D-033 · a piece a conversation holds moved without a verb — every window hears that the
   * work moved** — at once, and once per change, as it does for the verbs that move a piece
   * ({@link theWorldMoved}): a turn's end stalls it, or leaves it waiting on the person who asked; a
   * turn drives it again; a card its provider raises or settles makes it wait on a person, or not.
   *
   * ⚑ **What a window draws of each open piece**: its COMPOSED state
   * ({@link composeWhatEachPieceIsWaitingOn}) and, for a stall, its cause ({@link howItsWorkIsDrawn})
   * — compared with the last read of that conversation ({@link heldAsLastRead}). ⚑ So a stall a wait
   * already covers says nothing, and nor does a row that moved no piece. ⛔ A piece that ended is the
   * verb's that ended it, and is not counted here; ⚑ a piece first seen as its give opened it —
   * `working`, or `waiting` while its brief is held — is the give's, which announced.
   *
   * ⚑ **Off the read its stall notice already takes** — {@link tellWhoeverGaveTheWork}'s, after every
   * `turn` and `status` row and at this host's own moments that stall or drive work outside one —
   * and two of its own, each once per moment and never per row of a stream: as a conversation starts
   * ({@link takeWhatItHolds}, which says nothing), and at the one background level that can stall
   * held work ({@link sayWhetherALevelMovedItsWork}).
   *
   * ⚠️ **What it says more than once**: a verb's move, said again by the next read of its holder; a
   * conversation's ending, by its teardown too; a held message's flush, before the turn it starts;
   * and a conversation this app run never started — read first by a replacement or a late stall —
   * which cannot know what a window last read, and says so whenever it holds open work.
   *
   * ⚠️ **What it does not see at once**: a card a person owes that opens or closes while another is
   * already open writes no `status` row, so the next row of that conversation says it. ⚑ **A turn's
   * start**: on Codex its words land before its provider's first `status` ({@link handToProvider}),
   * so the read there sees the drive they name. On Claude the `status` comes first at every turn
   * (`099`), and for as long as the turn applies a model, effort or mode change; the read there finds
   * every open piece driven until the words name one (`derivePieces`). ⚑ So the words' own row
   * compares again ({@link HostedSession.itsWorkWasReadBeforeItsWords}), and says what moved back.
   */
  private sayWhenItsWorkMoved(holder: string, composed: readonly PieceRow[]): boolean {
    const now = howItsWorkIsDrawn(composed)
    const before = this.host.heldAsLastRead().get(holder)
    this.host.heldAsLastRead().set(holder, now)
    const moved =
      before === undefined
        ? now.size > 0
        : composed.some((piece) => {
            const drawn = now.get(piece.piece)
            if (drawn === undefined) return false
            const was = before.get(piece.piece)
            return was === undefined
              ? piece.state !== 'working' && piece.state !== 'waiting'
              : was !== drawn
          })
    return moved
  }

  sayWhetherALevelMovedItsWork(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'background_work' | 'scheduled_work' }>,
  ): void {
    if (capabilitiesFor(session.provider).backgroundWake.state !== 'available') return
    const ended = event.type === 'background_work' ? event.ended?.id : undefined
    const running = session.background.running.filter((one) => one.id !== ended)
    if (running.length > 0 || session.scheduled.jobs.length > 0) return
    void this.sayWhatMoved(session.id)
  }

  sayWhatMoved(holder: string): void | Promise<void> {
    return this.readWhatItHolds(holder, { compare: true, tell: false })
  }

  takeWhatItHolds(holder: string): void {
    // The next status read establishes this baseline without making registration wait for it.
    if (this.deps.windowReader !== undefined) return
    try {
      this.host
        .heldAsLastRead()
        .set(
          holder,
          howItsWorkIsDrawn(this.composedForItsGiver(this.deps.store.piecesOwnedBy(holder))),
        )
    } catch (error) {
      console.warn(
        `runtime host could not read what ${holder} holds as it started: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * ⚑ **D-033 · the pieces a conversation holds, COMPOSED** — the one read behind its stall notice
   * ({@link tellWhoeverGaveTheWork}) and behind what every window hears of them
   * ({@link sayWhenItsWorkMoved}).
   *
   * ⚠️ **676 · F1 — no `RowsUnread` here, on purpose**: a push has no payload to carry a count in, and
   * a torn row it meets is warned where it is skipped — see {@link oneWaitReadPerAnswer}.
   */
  private readWhatItHolds(holder: string, wanted: HeldRead): void | Promise<void> {
    if (this.host.launches().closed) return
    try {
      if (this.deps.windowReader === undefined) {
        const pieces = this.composedForItsGiver(this.deps.store.piecesOwnedBy(holder))
        if (this.applyHeldRead(holder, pieces, wanted)) this.host.theWorldMoved('work')
        return
      }
      const waiting = this.heldToRead.get(holder)
      this.heldToRead.set(holder, {
        compare: wanted.compare || waiting?.compare === true,
        tell: wanted.tell || waiting?.tell === true,
      })
      return (this.readingHeld ??= this.readHeldTogether())
    } catch (error) {
      console.warn(`runtime host could not read what ${holder} holds: ${errorMessage(error)}`)
    }
  }

  private applyHeldRead(holder: string, pieces: readonly PieceRow[], wanted: HeldRead): boolean {
    const moved = wanted.compare && this.sayWhenItsWorkMoved(holder, pieces)
    if (wanted.tell) for (const piece of pieces) this.tellIfNobodyHasYet(piece)
    return moved
  }

  private async readHeldTogether(): Promise<void> {
    // Registration and a burst of provider statuses finish before this read is sent.
    await Promise.resolve()
    let busyReported = false
    try {
      while (this.heldToRead.size > 0 && !this.host.launches().closed) {
        const waiting = this.heldToRead
        this.heldToRead = new Map()
        let given: WorkOutOf
        try {
          given = await this.host.openWorkOfEach([...waiting.keys()], 'throw')
        } catch (error) {
          if (this.host.launches().closed) return
          if (windowReadWasBusy(error)) {
            // Keep the same pending work until a place is free, without folding it on main.
            for (const [holder, wanted] of waiting) {
              const pending = this.heldToRead.get(holder)
              this.heldToRead.set(holder, {
                compare: wanted.compare || pending?.compare === true,
                tell: wanted.tell || pending?.tell === true,
              })
            }
            if (!busyReported) {
              console.warn(`runtime host could not read held work: worker-busy`)
              busyReported = true
            }
            await new Promise<void>((resolve) => {
              setTimeout(resolve, 1000).unref()
            })
            continue
          }
          // openWorkOfEach already tried the old read for a genuine reader failure.
          console.warn(`runtime host could not read held work: ${errorMessage(error)}`)
          return
        }
        if (this.host.launches().closed) return
        let moved = false
        for (const [holder, wanted] of waiting) {
          try {
            const pieces = this.composedForItsGiver(this.deps.store.piecesOwnedBy(holder), given)
            moved = this.applyHeldRead(holder, pieces, wanted) || moved
          } catch (error) {
            console.warn(`runtime host could not read what ${holder} holds: ${errorMessage(error)}`)
          }
        }
        try {
          if (moved) this.host.theWorldMoved('work')
        } catch (error) {
          console.warn(`runtime host could not announce held work: ${errorMessage(error)}`)
        }
      }
    } finally {
      this.readingHeld = undefined
      if (this.host.launches().closed) this.heldToRead.clear()
    }
  }

  /** `pieces` as a stall notice reads them: as an archive left each, with what its holder waits on. */
  private composedForItsGiver(
    pieces: readonly PieceRow[],
    workOut?: WorkOutOf<StateWork>,
  ): readonly PieceRow[] {
    return composeWhatEachPieceIsWaitingOn(
      pieces.map((piece) => this.asAnArchiveLeftIt(piece)),
      this.whatEachHolderWaitsOn(workOut),
    )
  }

  private asAnArchiveLeftIt(piece: PieceRow): PieceRow {
    if (piece.state !== 'waiting-on-purpose') return piece
    const archivedAt = this.host.archivedAt(piece.owner)
    if (archivedAt === null) return piece
    return { ...piece, state: 'stalled', stalledBecause: 'turn_interrupted', stalledAt: archivedAt }
  }

  private whatEachHolderWaitsOn(
    workOut?: WorkOutOf<StateWork>,
  ): (holder: string) => WhatAConversationIsWaitingOn {
    const ledger = this.host.oneStateLedgerReadPerAnswer()
    return this.host.oneWaitReadPerAnswer((id) => {
      const read = ledger(id)
      if (!this.host.itIsArchived(id)) return read
      return { ...read, routings: read.routings.filter((one) => one.went.to !== 'a-person') }
    }, workOut)
  }

  /**
   * 🔴 **The same obligation asked from the OTHER end of the edge** (404, HO-018 §2.1 ·
   * criterion 4) — *is there work THIS conversation gave out that nothing is driving?*
   *
   * ## ⛔ Why a second trigger exists at all, measured
   *
   * ⚠️ **{@link tellWhoeverGaveTheWork} hangs off a provider's own events**, and `402` measured what
   * that costs: F6, row 15 — `1 inbound row on the pm; "is not being worked on" ABSENT` — beside a
   * row 14 that PASSED with `1 work_restarted` and the task `stalled` `because: app_restarted`.
   * 🔴 **A conversation that is not running pumps nothing, and a restart is exactly the moment
   * nothing is running**, so criterion 14's own cause could never reach a parent.
   *
   * ⛔ **The repair is not a call the launch forgot to make.** At construction there is no slot for
   * anybody: `settleRestartedWork` writes into ledgers, and `queueMessage` needs a live conversation
   * to put words into. ⚑ **So the trigger is the moment that changes** — a parent becoming
   * reachable — and this runs from {@link register}, once, for every conversation this host takes
   * up, whether a person opened it or an agent spawned it.
   *
   * ## ⚠️ It is not a poll, a clock or a surface, and each of those is a rule
   *
   * ⛔ **No timer.** HO-018 §2.2 withdrew criterion 5 and `400` deleted the assertions that served
   * it; a push driven by a clock would put back exactly what was retracted. ⚑ This fires on an
   * event — a session registering — and never on an interval.
   *
   * ⛔ **No surface.** A spawned parent registers with {@link NO_SURFACE} and `alive: false`, and
   * this line sits nowhere near a sink gate: `396` §2.1's rule is that a gate answering *is anybody
   * looking?* must not decide whether work happens.
   *
   * ⛔ **Not a reader.** `list_tasks` already computes the same fact on demand; what this adds is
   * that the parent is TOLD, which is HO-018 §2.1's whole amendment.
   */
  tellAboutWorkItGaveOut(session: HostedSession): void {
    this.host.itIsToldNow(session.id)
    try {
      // 🔴 **603 · composed, for {@link tellWhoeverGaveTheWork}'s reason** — a parent coming up
      // must not be handed a notice about a child that is waiting on IT.
      // ⚠️ **676 · F1 — no `RowsUnread` here, on purpose**: a push has no payload to carry a count
      // in, and a torn row it meets is warned where it is skipped — see {@link oneWaitReadPerAnswer}.
      // ⚑ **D-017 · R10 — and what the ones it took the place of gave** ({@link theIdsItStandsFor}):
      // their work is this conversation's to be told about.
      // A stall is told only of open work, so only open work is read; with a window worker it is
      // folded there, since each giver's fold reads every ledger it gave to (card 1344 follow-up).
      const given = this.host.openWorkGivenBy(this.host.theIdsItStandsFor(session.id))
      if (!(given instanceof Promise)) this.tellAboutThe(given)
      else
        void given
          .then(async (pieces) => {
            // What each holder waits on counts its own open given work: read there too.
            const workOut = await this.host.openWorkOfEach(pieces.map((piece) => piece.owner))
            // Read off the main thread: told only while this session is still the one running.
            if (this.host.slots().get(session.id)?.session !== session) return
            this.tellAboutThe(pieces, workOut)
          })
          .catch(this.couldNotTell(session))
    } catch (error) {
      this.couldNotTell(session)(error)
    }
  }

  private tellAboutThe(given: readonly PieceRow[], workOut?: WorkOutOf<StateWork>): void {
    if (this.host.launches().closed) return
    for (const piece of this.composedForItsGiver(given, workOut)) this.tellIfNobodyHasYet(piece)
  }

  /** Do not escape through register: an unreadable database must not cost the conversation. */
  private couldNotTell(session: HostedSession): (error: unknown) => void {
    return (error) =>
      console.warn(
        `runtime host could not report work given out by ${session.id}: ${errorMessage(error)}`,
      )
  }

  private tellIfNobodyHasYet(piece: PieceRow): void {
    if (!aStallItsGiverCanBeToldOf(piece)) return
    // A quiet turn first gives its holder a chance to settle the work.
    if (piece.stalledBecause === 'turn_ended') return
    if (
      piece.providerTurnFailure !== undefined &&
      this.host.piecesCoveredByProviderFailureNotice(piece.owner).has(piece.piece)
    )
      return
    if (this.host.startComingAfterTheRestart().has(piece.owner)) return
    if (this.host.aReopenIsBeingDecidedFor().has(piece.owner)) return
    if (this.host.launches().closed && piece.stalledBecause === 'background_stopped') return
    if (this.aDeliveryIsAboutToDriveIt(piece)) return
    const slot = this.host.slots().get(this.host.theOneInItsPlace(piece.giver))
    const parent = slot?.phase === 'live' ? slot.session : null
    if (parent === null) {
      if (slot === undefined) this.startTheGiverFor(piece)
      return
    }
    const what = toldOf(piece.piece, piece.stalledBecause)
    if (parent.toldAboutStall.has(what)) return
    if (parent.liveness.current.state === 'disconnected')
      return this.host.tellOnceItsServerIsBack(parent.id)
    parent.toldAboutStall.add(what)
    const cause = piece.stalledBecause
    parent.telling = parent.telling.then(() => this.tellOneParent(parent, piece, cause))
  }

  private theRestartEnded(conversation: string, cause: TaskStallCause): boolean {
    if (aRestartStalledIt(cause)) return true
    if (cause !== 'background_stopped') return false
    try {
      return this.deps.store.whatTheQuitClosed().includes(conversation)
    } catch {
      return false
    }
  }

  private aDeliveryIsAboutToDriveIt(piece: PieceRow): boolean {
    if (!aStallItsGiverCanBeToldOf(piece)) return false
    const cause = piece.stalledBecause
    if (!ITS_OWNER_RUNNING_AGAIN_DRIVES_IT[cause]) return false
    const holder = piece.owner
    if (!this.host.runsNow(holder)) return false
    const arriving = this.host.arrivals().has(holder)
    const session = this.host.slots().get(holder)?.session ?? null
    if (session !== null && session.holdingQueue > 0) return true
    const mayGoBack = piece.aTurnMayGoBackToIt === true
    if (mayGoBack && session !== null && this.host.aTurnRunsIn(session)) return true
    if (arriving) {
      this.host.askAgainOnceItArrived().add(holder)
      return true
    }
    // Words waiting for a new sign-in do not continue the interrupted work in this life.
    const wordsMayGoBack = mayGoBack && session?.itsSignInMovedOn !== true
    let automaticWordsWait = false
    for (const held of session?.mailbox ?? []) {
      const drives = held.piece ?? held.drives
      if (
        !wordsMayGoBack &&
        held.interrupting === undefined &&
        drives !== undefined &&
        drives !== piece.piece
      ) {
        continue
      }
      if (aPersonsOwn(held)) return true
      automaticWordsWait = true
    }
    // Only eligible automatic words depend on the provider's current reset.
    return (
      automaticWordsWait &&
      (session === null ||
        this.host.theResetItWaitsFor(
          session.provider,
          this.host.limitAccountOf(session.id, session.lifeSince),
        ) === null)
    )
  }

  private startTheGiverFor(
    piece: PieceAConversationGave & { readonly stalledBecause: TaskStallCause },
  ): void {
    if (this.host.launches().closed || aRestartStalledIt(piece.stalledBecause)) return
    if (piece.stalledBecause === 'server_removed') {
      // Asked again at every check of its server, also of one removed long ago: only its removal
      // starts a giver, and one that cannot start is tried once.
      if (!this.aPersonRemovedItsServer.has(piece.owner)) return
      if (this.startedForARemovedServer.has(piece.piece)) return
    } else {
      // What stopped before this app was up is news all the same when its server says it only now.
      const since = Math.min(this.host.upSince(), this.toldLateFrom.get(piece.owner) ?? Infinity)
      if (piece.stalledAt === null || piece.stalledAt < since) return
    }
    if (this.host.repairingStartup()) return
    const giver = this.host.theOneInItsPlace(piece.giver)
    if (this.host.startable(giver) === null) return
    // An archived giver is told when something brings it back.
    if (this.host.keptStopped(giver)) return
    if (this.deps.store.workReportedTo(giver).has(toldOf(piece.piece, piece.stalledBecause))) return
    if (piece.stalledBecause === 'server_removed') this.startedForARemovedServer.add(piece.piece)
    this.host.ensureRunning(giver, null).catch((error: unknown) => {
      if (aServerNotReached(error) !== null) this.host.tellOnceItsServerIsBack(giver)
      console.warn(
        `runtime host could not start ${giver} to tell it about ${piece.piece}: ${errorMessage(error)}`,
      )
    })
  }

  private worksAgain(holder: string): boolean {
    const session = this.host.slots().get(holder)?.session ?? null
    return session !== null && (session.flushing !== null || this.host.aTurnRunsIn(session))
  }

  private async tellOneParent(
    parent: HostedSession,
    piece: PieceAConversationGave,
    cause: TaskStallCause,
  ): Promise<void> {
    if (this.host.launches().closed) return
    try {
      // 🔴 **614 · the ledger read, here and not inside the composer** (`HO-088` §5.2) —
      // `reply-rails.ts` has no store and must not grow one.
      //
      // ⛔ **By {@link PieceRow.owner}**, the conversation the sentence is already about, and
      // never by the slot map: a child this host is not running still has a ledger, and the two
      // triggers reach this line from opposite ends of the edge — {@link tellWhoeverGaveTheWork}
      // from the CHILD's own pump and {@link tellAboutWorkItGaveOut} from the PARENT registering.
      //
      // ⚠️ **One query per notice, and a notice is sent at most once per piece** —
      // {@link HostedSession.toldAboutStall}, never by a child's turns. It is indexed on
      // `events.turn_id` and narrowed by the same sub-select `lastEndedTurn` uses, so it costs what
      // that read costs.
      // ⚑ **624 · the NAME is read here too, beside the ledger read, and for its reason** —
      // see {@link whatToCallTheConversation}. ⛔ `reply-rails.ts` has no store and must not
      // grow one, which is the boundary `614` stated when it put the words read on this line.
      const { text, agents } = undrivenWorkText(
        piece,
        cause,
        this.host.theExchangeShownWith(piece),
        this.host.whatToCallTheConversation(piece.owner),
        theAskNamed(
          piece.stalledBy,
          (conversation) => this.host.nameByItsWorkUnder(conversation, piece.piece),
          parent.id,
        ),
        (who) => this.host.nameByItsWork(who.conversation),
        this.mayReadTheTranscriptOf(piece.owner),
        this.theRestartEnded(piece.owner, cause),
        this.host.whatStillRunsIn(piece.owner),
        this.host.slots().get(piece.owner)?.session?.lastStopEnded ?? [],
        this.worksAgain(piece.owner),
        (conversation) => this.host.theOneInItsPlace(conversation) === parent.id,
      )
      const held = await this.host.queueMessage(parent.id, text, THE_APP_ITSELF, [], 'notice', {
        report: workUndriven(piece, cause),
        agentsWords: agents,
      })
      this.host.publishOurs(parent, {
        type: 'work_stall_told',
        piece: piece.piece,
        cause,
        how: 'pushed',
        ...(held.outcome === 'queued' ? { messageId: held.messageId } : {}),
      })
    } catch (error) {
      if (aServerNotReached(error) !== null && !mayHaveArrived(error)) {
        parent.toldAboutStall.delete(toldOf(piece.piece, cause))
        this.host.tellOnceItsServerIsBack(parent.id)
      }
      console.warn(
        `runtime host could not tell ${parent.id} that ${piece.piece} is undriven: ${errorMessage(
          error,
        )}`,
      )
    }
  }

  settleTheNoticesFor(session: HostedSession): void | Promise<void> {
    return this.readWhatItHolds(session.id, { compare: false, tell: true })
  }

  /** Read any known conversation's transcript, including an empty one. */
  async readTranscript(target: string, read: TranscriptAsked): Promise<TranscriptAnswer> {
    if (!this.mayReadTheTranscriptOf(target)) {
      return { ok: false, refusal: 'no-such-agent' }
    }
    let from: TranscriptAuthor | undefined
    if (read.from === 'a-person' || read.from === 'this-app') from = { is: read.from }
    else if (read.from !== undefined) {
      const conversation = resolveConversationAddress(read.from, this.deps.store)
      if (!this.mayReadTheTranscriptOf(conversation)) {
        return { ok: false, refusal: 'no-such-agent', field: 'from' }
      }
      from = { is: 'a-conversation', conversation }
    }
    let about: string | undefined
    if (read.about !== undefined) {
      const piece = this.deps.store.workByLabel(read.about)
      if (piece === null) return { ok: false, refusal: 'no-piece-by-that-name', field: 'about' }
      about = piece.piece
    }
    const query: TranscriptRead = {
      back: read.back,
      search: read.search,
      ...(from === undefined ? {} : { from }),
      ...(read.since === undefined ? {} : { since: read.since }),
      ...(read.until === undefined ? {} : { until: read.until }),
      ...(read.before === undefined ? {} : { before: read.before }),
      ...(about === undefined ? {} : { about }),
      ...(read.kind === undefined ? {} : { kind: read.kind }),
      ...(read.lastAnswer === undefined ? {} : { lastAnswer: read.lastAnswer }),
    }
    const name = this.host.whatToCallTheConversation(target)
    const readAgentTranscript = this.deps.readAgentTranscript
    const snapshot =
      readAgentTranscript === undefined
        ? {
            readAt: this.host.now(),
            lastExchange: this.deps.store.lastExchange(target),
            ...this.deps.store.transcript(target, query),
          }
        : await readAgentTranscript(target, query)
    return { ok: true, name, ...snapshot }
  }

  private mayReadTheTranscriptOf(target: string): boolean {
    return this.host.slots().has(target) || this.deps.store.recordedOne(target) !== null
  }
}
