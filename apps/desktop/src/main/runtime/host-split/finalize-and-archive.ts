import type { HostedSession } from './hosted-session'
import { sessionSignInKey } from './sign-ins'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { type SessionEnding, terminalFor } from '../session-disclosures'
import { RecordWriteFailed } from '../record-write'
import { isRunnableHeldMessage, type OwedQuestion } from './deliveries'
import { type RuntimeEventSink, THE_APP_ITSELF, type Caller } from '../conversation-caller'
import { theProviderLostIt, SET_ASIDE_FOR, type BringingBack, type SetAsideFor } from './reopens'
import type { ArchiveOutcome } from '../../../shared/conversation-archive'
import { NEWER_WORDS_AFTER_THE_ARCHIVE } from './wakes-and-restarts'
import type { ItsLedger } from '../work-records'
import type { NotStartedBecause } from '@brobot2/runtime'
import { onAServer, type Provider } from '@brobot2/shared'
import type { ArchivedConversations } from '../../archived-file'
import type { ReopenQueue } from '../reopen-queue'
import type { RuntimeChangeMessage, RuntimeEventMessage } from '../../../shared/runtime-ipc'
import type { LinkAnswers } from '../link-answers'
import type { PieceRow } from '../../../shared/task-contracts'
import type { QueuedMessage } from '../queued-message'
import type { ScheduleLevel } from '../../../shared/agent-state-contracts'
import type { SessionSlot } from './session-slot'
import type { LaunchRegistry } from '../launch-registry'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionStore } from '../../db/session-store'
import type { SessionLives } from '../../database/session-lives'
import { whichServerStarted } from '../host-connections'

/** What FinalizeAndArchive reaches in RuntimeHost, each read only when called. */
interface FinalizeAndArchiveHost {
  /** Whether the person paused every conversation: no new turn starts. */
  paused(): boolean
  archived(): ArchivedConversations
  bringingBack(): Map<string, BringingBack>
  heldAtAStop(): Map<string, QueuedMessage[]>
  launches(): LaunchRegistry
  quitRecorded(): boolean
  linkAnswers(): LinkAnswers
  owedAsLastRead(): Map<string, readonly OwedQuestion[]>
  reopeningForApprovedTools(): Set<string>
  reopeningForWhatWaited(): Set<string>
  settingAside(): Map<string, SetAsideFor>
  signInReopens(): ReopenQueue
  signInRestarts(): WeakSet<HostedSession>
  signInStops(): Set<HostedSession>
  slots(): Map<string, SessionSlot>
  startsInFlight(): Map<string, Promise<string>>
  waitAsLastRead(): Map<string, ItsLedger>
  workOutAsLastRead(): Map<string, readonly PieceRow[]>
  announceTheWorkItHolds(sessionId: string): void
  armItsWakeUp(
    conversation: string,
    lastLifeEnded: Promise<unknown>,
    earlierWordsEndBecause?: string,
    lastKnown?: ScheduleLevel,
    itsLedgerSays?: Readonly<Record<string, NotStartedBecause>>,
  ): void
  armItsWakeUpAtItsStop(session: HostedSession): void
  aServiceMayTakeItsNext(conversation: string): void
  close(sessionId: string, by: Caller): Promise<void>
  copyHomeWhenIdle(provider: Provider, key: string): Promise<void>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  forgetItsWakeUp(conversation: string): void
  handOnWhatItHeld(session: HostedSession): void
  hasRunnableMessagesWaitingIn(sessionId: string): boolean
  moveTheListing(): void
  moveThePersons(): void
  now(): number
  recordItsMissingSessionWake(conversation: string): void
  recordCommand(session: HostedSession, command: () => Promise<void>, table?: string): Promise<void>
  sessionLives(): SessionLives
  settleTheNoticesFor(session: HostedSession): void
  stateMayHaveMoved(conversation: string): void
  stopProvider(session: HostedSession): Promise<boolean>
  tellAskersTheirAnswererWasArchived(answerers: readonly string[]): void
  tellWhoeverGaveTheWork(holder: string): void
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  announceStarredRecordsChanged(ids: Iterable<string>): void
  stopTheTree(tree: readonly string[]): Promise<void>
  aLaunchThatWroteNothing(session: HostedSession, ending: SessionEnding): string | null
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void
}

type FinalizeAndArchiveDeps = {
  readonly store: Pick<SessionStore, 'conversationTree' | 'parentOf' | 'recordedOne'>
} & Pick<RuntimeHostDeps, 'stopWorkerCommands'>

/** What writing the statuses of waits that ended while archived reads and writes. */
type EndedWaitDeps = {
  readonly store: Pick<
    SessionStore,
    'append' | 'atomically' | 'nextOrdinal' | 'openPiecesOf' | 'rootLines' | 'rootOf'
  >
}

/** A conversation's finalizer, the starts that carry on what a stop held, and archiving, restoring and deleting its tree. */
export class FinalizeAndArchive {
  constructor(
    private readonly readDeps: () => FinalizeAndArchiveDeps & EndedWaitDeps,
    private readonly host: FinalizeAndArchiveHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): FinalizeAndArchiveDeps & EndedWaitDeps {
    return this.readDeps()
  }

  async runFinalize(session: HostedSession, ending: SessionEnding): Promise<void> {
    // ⚠️ **FIRST, before the provider is stopped and before the terminal is recorded** (077).
    // A message the user queued and this conversation never sent has to be accounted for while the
    // ledger will still take an entry for it — after `store.terminate` below, this session is over
    // and an event arriving then would be describing a conversation that had already ended. Every
    // ending reaches here (closed, stream-ended, stream-failed), so there is no path on which a
    // queued message quietly ceases to exist.
    try {
      this.host.handOnWhatItHeld(session)
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) throw error
    }

    // ⚠️ **The termination RECEIPT** (070, from 068 finding 3): whether the provider confirmed it
    // stopped, which the turn's recorded ending states.
    let stopped = false
    try {
      stopped = await this.host.stopProvider(session)
    } catch (error) {
      // `stopProvider` already swallows the adapter's own failure; this is the belt for anything
      // else — the point is that an unstoppable provider must not also cost us the durable record.
      console.warn(
        `runtime session ${session.id}: stopping the provider threw: ${errorMessage(error)}`,
      )
    }

    try {
      // The commands of a conversation on a server run there, and a folder of the server's is not
      // one of this Mac's, to stop commands in or to keep others out of.
      const here = (one: HostedSession) => !onAServer(one.connection)
      const occupied = () =>
        [...this.host.slots().values()].flatMap((slot) =>
          slot.session !== null && slot.session !== session && here(slot.session)
            ? [slot.session.cwd]
            : [],
        )
      if (here(session)) await this.deps.stopWorkerCommands?.(session.cwd, occupied)
    } catch (error) {
      console.warn(`runtime session ${session.id}: command cleanup failed:`, error)
    }

    // The terminal state is the fact the next launch depends on. Through `recordCommand()` like
    // every other write, so a broken database costs durability and not the teardown.
    try {
      await this.host.recordCommand(
        session,
        async () => {
          // Dropping the app's link does not end the turn running on the server.
          if (
            this.host.quitRecorded() &&
            whichServerStarted(session.connection, session.handle).onServer
          )
            return
          const abandoned = await this.host.sessionLives().terminate(
            session.id,
            terminalFor(ending),
            // ⛔ **The turn's ending is the RECEIPT's to state, not the intention's** (222 §3, from
            // 208 H3). `stopped` is whether the provider confirmed it stopped inside the bound, or
            // whether we gave up waiting and let go of the handle. It was hard-coded `'ended'` — *"the session ended underneath this turn"* — on
            // both branches, so a teardown that could not confirm anything wrote the same durable
            // ending as one that could, and the Sessions page then said it in the same word.
            //
            // ⚑ **H3's own remedy, in the one place 222's scope reaches:** *"timeout should produce
            // unknown/still owned."* We know the turn produced no `turn` event; we do NOT know it
            // stopped. `unknown` is the member 045 added for exactly "we did not observe how it went",
            // and using it here costs nothing else — `launches.finish` still holds the id against the
            // unbounded `session.terminated`.
            //
            // ⚠️ **This does not tri-state the SESSION.** The row is terminal either way: this app has
            // let go and the conversation is over as far as anything here can act on it. What was
            // over-claimed is how its last TURN ended, and that is the field being corrected.
            stopped ? 'ended' : 'unknown',
            this.host.now(),
            // A launch its provider never named and no turn went into: its next start is a first
            // start, as a first message's is. Let go in the same write that ends the session.
            this.host.aLaunchThatWroteNothing(session, ending),
          )
          // Reported on EVERY ending, including a deliberate close. The first version of this line
          // suppressed the `closed` case as ordinary, which was two mistakes: closing a chat mid-turn is
          // worth a line, and the condition was very nearly unreachable anyway — see the note on
          // {@link finalize} about which caller actually gets here first on that path.
          if (abandoned) {
            console.warn(`runtime session ${session.id}: a turn was still open (${ending})`)
          }
        },
        'provider_session,turn,events',
      )
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) throw error
    }

    // 🔴 **The app-side cause, settled where the app writes it** (404, criterion 4).
    //
    // ⛔ **Here and not at the pump, because it does not arrive there.**
    // {@link TaskStallCause.message_never_sent} is {@link handOnWhatItHeld}'s row a few lines above
    // (a handover the stop cut); `400` measured that such a row is invisible to a hook hanging off a
    // provider's events. ⚑ The turn a stop interrupted stalls what it drove on the provider's own
    // rows, which the pump tells; the terminal status moves no piece by being a stop (D-016c).
    //
    // ⛔ **AFTER the terminal is recorded**, so the fold has every row this teardown writes and the
    // cause a parent is told is the last one that stands rather than the first one seen.
    //
    // ⚑ **A quit is quiet.** `closeAll` marks every slot `closing` before any teardown resolves, and
    // {@link tellIfNobodyHasYet} pushes only into a `live` parent and starts a stopped one only while
    // the app is not quitting ({@link startTheGiverFor}) — so nothing queues a message into a
    // conversation that is going away, and every notice a quit owes is delivered by
    // {@link tellAboutWorkItGaveOut} at that giver's next start.
    this.host.settleTheNoticesFor(session)

    // Whatever ended the stream, stop watching for silence in it — and let go. These two are the
    // steps that MUST happen: a session left in the map is one `closeAll()` will wait on forever,
    // and a timer left armed is a callback into a session nobody will look at again. The timers are
    // injected, so `stop()` is not ours to promise cannot throw.
    try {
      session.liveness.stop()
    } catch (error) {
      console.warn(`runtime session ${session.id}: stopping liveness threw: ${errorMessage(error)}`)
    }
    // The reservation goes with the session: the id is free again only once nothing is left to own.
    this.host.slots().delete(session.id)
    void Promise.resolve(session.terminated).then(
      () => this.host.copyHomeWhenIdle(session.provider, sessionSignInKey(session)),
      () => undefined,
    )
    // ⚑ **D-019 · stopped: only its ledger speaks for it now**, read afresh when it is next asked.
    this.host.waitAsLastRead().delete(session.id)
    this.host.workOutAsLastRead().delete(session.id)
    this.host.owedAsLastRead().delete(session.id)
    this.host.stateMayHaveMoved(session.id)
    // 🔴 **534 · the conversation is over, and every list that carries it has a new answer** — the
    // row's `status` was written by `store.terminate` above and its `running` is now `not-running`
    // because there is no slot. ⛔ **After the delete, not before it**, which is this channel's one
    // ordering rule: an announcement that arrives while the slot is still in the map would send a
    // window to fetch the world it already has.
    //
    // ⚠️ **Reached by all four endings** — a close, a stream that simply
    // ended, a failure, and the quit — which is what makes this the line rather than
    // {@link RuntimeHost.close}'s.
    this.host.theWorldMoved('conversations')
    // 🔴 **689 · …and the WORK it held moved with it** (`673` F-7).
    // ⛔ The turn a stop interrupted stalls what it drove, and the terminal `status` ends a drive that
    // was still open — rows the PUMP appends, whose read since D-033 announces what they moved (a
    // stream that failed under the host delivers neither, `derivePieces`) — and a handover it cut
    // writes `message_never_sent`, which no row of the pump's follows; so a parent's Work tab,
    // which re-reads only on `work`, would keep the old word for up to 30 s. ⚑ Here for this line's reason: all four
    // endings reach it. ⚠️ **Its place INSIDE the teardown is not what orders it after the stall** —
    // the pump delivers the provider's `status: ended` before the teardown begins, on every path
    // `689` could drive: a row that moved this line to the top survived, and was dropped (see the
    // `689` table's docstring).
    this.host.announceTheWorkItHolds(session.id)
    // …and the PROVIDER goes with its own termination, which is a later moment whenever the stop
    // above timed out (070, from 068 finding 2). Until then the id stays refused — a resume into
    // that gap is how two providers end up writing one transcript, and it is not a hypothetical:
    // the UI's Reopen button is one click away from a session that has just failed to close.
    //
    // ⚠️ **An adapter whose `close()` NEVER settles therefore refuses that conversation for the rest
    // of the app run**, and that is the deliberate half of this trade rather than an oversight the
    // review found — it found it twice, so it is worth stating where it happens. The alternative is
    // to guess a moment at which an unstoppable provider is assumed dead, and every such moment is a
    // timeout wearing a number: past it, Reopen starts a second child onto a transcript the first is
    // still writing. Refusing costs one conversation until the next launch, which clears the
    // registry with the process that held it. Nothing durable is lost — `store.terminate` above ran
    // long before this line, so the row is recorded, readable and exportable throughout.
    this.host.launches().finish(session.launch, session.terminated ?? undefined)
    // ⚑ **D-017 · R3 — what it held is delivered now**: it is started again once its provider has
    // gone, and those messages go first ({@link putBackWhatWaitedForThisStart}).
    void Promise.resolve(session.terminated).then(
      () => {
        if (
          this.host
            .heldAtAStop()
            .get(session.id)
            ?.some(
              (queued) =>
                isRunnableHeldMessage(queued) &&
                queued.authorship.appNotice !== 'a-scheduled-job-that-will-not-run',
            ) &&
          !this.host.signInStops().has(session) &&
          session.diedOnAStaleSignIn !== true
        ) {
          const start = (): Promise<void> => this.startForWhatItHeld(session)
          return this.host.signInRestarts().has(session)
            ? this.host.signInReopens().run(start)
            : start()
        }
      },
      () => undefined,
    )
    // 🔴 **D-029 · R1 — and what it had scheduled wakes it**: the wake-up is armed in the same
    // synchronous stretch as the mark above, so the flush says *scheduled* rather than *idle*.
    this.host.armItsWakeUpAtItsStop(session)
  }

  /**
   * ⚑ **D-017 · R3 — started again for what it held**; a start that fails leaves them waiting for the
   * next one.
   *
   * ⚑ **Onto the window that owned it, while that window is still there** —
   * {@link reopenOnARenewedSignIn}'s rule: the conversation stays that person's, and the window takes
   * it back on the `reopened` row, so a person's own close-and-reopen in that window attaches it
   * rather than meeting `held-by-nobody` (a conversation an agent spawned is not one
   * {@link aPersonsWindowTakesIt} may take). ⚑ With none, it starts with no window, claimable. ⚠️
   * `session.sink` IS the owner's surface: a claim installs it and a release puts {@link NO_SURFACE}
   * back ({@link release}), whose `alive` is `false`.
   */
  async startForWhatItHeld(session: HostedSession): Promise<void> {
    const watching = session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
    await this.startToSendWhatItHeld(session.id, watching)
  }

  /** {@link startForWhatItHeld} by id, onto `watching` or no window. */
  async startToSendWhatItHeld(sessionId: string, watching: RuntimeEventSink | null): Promise<void> {
    try {
      if (this.host.launches().closed || this.host.paused()) return
      // An archived conversation keeps what it held until it is brought back.
      if (this.keptStopped(sessionId)) return
      // Only words that drive a turn start it; notices and a new brief wait for its next input.
      if (
        this.host.heldAtAStop().get(sessionId)?.some(isRunnableHeldMessage) !== true &&
        !this.host.hasRunnableMessagesWaitingIn(sessionId)
      )
        return
      await this.host.ensureRunning(sessionId, watching)
    } catch (error) {
      console.warn(
        `runtime host could not start ${sessionId} for the messages it held: ${errorMessage(error)}`,
      )
      if (theProviderLostIt(error)) this.host.recordItsMissingSessionWake(sessionId)
    } finally {
      // ⚑ A reopen on the current sign-in is said by the start that answers it, or by none
      // ({@link reopeningForWhatWaited}).
      this.host.reopeningForWhatWaited().delete(sessionId)
      this.host.reopeningForApprovedTools().delete(sessionId)
    }
  }

  /** Whether nothing may start this conversation: it is archived, or being archived or deleted. */
  keptStopped(sessionId: string): boolean {
    return this.host.archived().has(sessionId) || this.host.settingAside().has(sessionId)
  }

  /**
   * Archives a conversation and every conversation below it. What runs in them is stopped as the
   * app stops a conversation; every record and file is kept. They are left out of the rail, Team and
   * the person's queue. Automatic wakes stay parked. A message, an answer, a question or a give
   * that starts it brings it back. Reading it leaves it archived.
   */
  async archiveConversation(sessionId: string): Promise<ArchiveOutcome> {
    if (this.deps.store.recordedOne(sessionId) === null) {
      return { done: false, refusal: 'There is no conversation by that name to archive.' }
    }
    const tree = this.deps.store.conversationTree(sessionId)
    if (tree.some((conversation) => this.host.settingAside().has(conversation))) {
      return { done: false, refusal: 'This conversation is already being archived or deleted.' }
    }
    try {
      this.host.archived().add(tree, this.host.now())
      this.host.moveTheListing()
      this.host.moveThePersons()
    } catch (error) {
      return { done: false, refusal: errorMessage(error) }
    }
    this.host.linkAnswers().invalidate()
    for (const conversation of tree) {
      this.host.bringingBack().delete(conversation)
      this.host.settingAside().set(conversation, 'archive')
    }
    try {
      await this.host.stopTheTree(tree)
      // A start that had begun before this, and waited on the stop, is refused while the tree is
      // still set aside: it is let finish here, so none of them brings the tree back afterwards.
      await Promise.allSettled(
        tree.flatMap((conversation) => this.host.startsInFlight().get(conversation) ?? []),
      )
    } finally {
      this.host.linkAnswers().invalidate()
      for (const conversation of tree) this.host.settingAside().delete(conversation)
    }
    this.host.tellAskersTheirAnswererWasArchived(tree)
    // A conversation that was idle says nothing as it is archived, so its givers are asked here.
    for (const conversation of tree) this.host.tellWhoeverGaveTheWork(conversation)
    this.host.theWorldMoved('conversations')
    this.host.announceStarredRecordsChanged(tree)
    return { done: true, conversations: tree }
  }

  /** Brings an archived conversation back to a person's lists, with its archived tree. */
  restoreConversation(sessionId: string): ArchiveOutcome {
    if (this.deps.store.recordedOne(sessionId) === null) {
      return { done: false, refusal: 'There is no conversation by that name to restore.' }
    }
    return this.restoreArchivedConversations(this.theArchivedTreeOf(sessionId))
  }

  private restoreArchivedConversations(archived: readonly string[]): ArchiveOutcome {
    if (archived.length === 0) {
      return { done: false, refusal: 'Neither this conversation nor any below it is archived.' }
    }
    const setAside = archived.flatMap(
      (conversation) => this.host.settingAside().get(conversation) ?? [],
    )
    if (setAside[0] !== undefined) {
      return {
        done: false,
        refusal: `This conversation${SET_ASIDE_FOR[setAside[0]]} now. Restore it once that is done.`,
      }
    }
    try {
      this.removeArchiveMarksWithWaitStatuses(archived)
    } catch (error) {
      return { done: false, refusal: errorMessage(error) }
    }
    this.publishArchiveRestoration(archived)
    return { done: true, conversations: archived }
  }

  /** Takes the archive marks off, and a timed wait that ended while archived becomes its status. */
  private removeArchiveMarksWithWaitStatuses(archived: readonly string[]): void {
    const now = this.host.now()
    const { entries, publishRemoval } = this.deps.store.atomically(() => {
      const entries = archived.flatMap((conversation) => {
        const since = this.host.archived().archivedAt(conversation)
        return since === null ? [] : this.appendArchivedWaitStatuses(conversation, since, now)
      })
      return {
        entries,
        publishRemoval:
          entries.length === 0 ? null : this.host.archived().removeInTransaction(archived),
      }
    })
    if (publishRemoval === null) this.host.archived().remove(archived)
    else publishRemoval()
    this.publishArchivedWaitStatuses(entries)
  }

  /** Inside the caller's write: each open piece whose timed wait ended while archived says so. */
  private appendArchivedWaitStatuses(
    conversation: string,
    archivedAt: number,
    restoredAt: number,
  ): readonly RuntimeEventMessage[] {
    const rows = this.archivedWaitStatuses(conversation, archivedAt, restoredAt)
    return rows.map(({ sessionId, event, at, ordinal: { atLeast } }) => {
      const ordinal = Math.max(atLeast, this.deps.store.nextOrdinal(sessionId))
      this.deps.store.append(sessionId, ordinal, event, at)
      return { sessionId, ordinal, at, event }
    })
  }

  /** The status rows a conversation's return from the archive writes. */
  archivedWaitStatuses(conversation: string, archivedAt: number, restoredAt: number) {
    const store = this.deps.store
    const root = store.rootOf(conversation)
    const lines = store
      .openPiecesOf(conversation)
      .map(({ piece, statusLine }) => ({ piece, statusLine }))
    if (root !== null)
      lines.push({ piece: root.piece, statusLine: store.rootLines(root.piece).statusLine })
    const atLeast = this.host.slots().get(conversation)?.session?.ordinal ?? 0
    return lines.flatMap(({ piece, statusLine }) => {
      const wait = statusLine?.on
      if (wait?.kind !== 'time' || wait.at < archivedAt || wait.at > restoredAt) return []
      const event = {
        type: 'work_status_set',
        piece,
        line: 'The wait ended while archived.',
        by: 'this-app',
      } as const
      return [{ sessionId: conversation, event, at: restoredAt, ordinal: { atLeast } }]
    })
  }

  /** After the write commits. */
  private publishArchivedWaitStatuses(entries: readonly RuntimeEventMessage[]): void {
    for (const entry of entries) {
      const session = this.host.slots().get(entry.sessionId)?.session
      if (session == null) this.host.showTheWindowsLookingAt(entry.sessionId, entry)
      else {
        session.ordinal = Math.max(session.ordinal, entry.ordinal + 1)
        this.host.emitOurs(session, entry)
      }
    }
  }

  publishArchiveRestoration(archived: readonly string[]): void {
    this.host.moveTheListing()
    this.host.moveThePersons()
    this.carryOnAfterTheStop(archived, NEWER_WORDS_AFTER_THE_ARCHIVE)
    this.host.theWorldMoved('conversations')
    this.host.announceStarredRecordsChanged(archived)
  }

  /**
   * A delivery that starts an archived conversation brings it back first. A restore that is
   * refused, a conversation being set aside or a failed write, leaves it archived and the delivery
   * goes on.
   */
  restoreArchiveForADelivery(conversation: string): void {
    if (!this.host.archived().has(conversation)) return
    if (this.deps.store.recordedOne(conversation) === null) return
    this.restoreArchivedConversations([conversation])
  }

  /** Removes an eligible archive mark in the give's transaction and publishes after commit. */
  restoreArchiveForNewWork(conversation: string): (() => void) | null {
    const archived = this.host.archived()
    if (
      !archived.has(conversation) ||
      this.deps.store.recordedOne(conversation) === null ||
      this.host.settingAside().has(conversation)
    ) {
      return null
    }
    const ids = [conversation]
    const since = archived.archivedAt(conversation)
    const statuses =
      since === null ? [] : this.appendArchivedWaitStatuses(conversation, since, this.host.now())
    const publishRemoval = archived.removeInTransaction(ids)
    return () => {
      publishRemoval()
      this.publishArchivedWaitStatuses(statuses)
      this.publishArchiveRestoration(ids)
    }
  }

  private removeArchiveMarks(archived: readonly string[]): void {
    this.removeArchiveMarksWithWaitStatuses(archived)
    this.host.moveTheListing()
    this.host.moveThePersons()
  }

  /** Restore during the person's explicit Reopen. A failed start puts these marks back. */
  bringBackFromTheArchive(sessionId: string): BringingBack | null {
    if (!this.host.archived().has(sessionId)) return null
    const archived = this.theArchivedTreeOf(sessionId)
    const archivedAt = new Map(
      archived.map((conversation) => [
        conversation,
        this.host.archived().archivedAt(conversation) ?? 0,
      ]),
    )
    this.removeArchiveMarks(archived)
    // Its own start judges its schedule and sends what it held; the others carry on once it has
    // started ({@link reopenSession}).
    const back: BringingBack = {
      others: archived.filter((conversation) => conversation !== sessionId),
      archivedAt,
      saying: 'Brought back from the archive: you opened it.',
    }
    this.host.bringingBack().set(sessionId, back)
    this.host.theWorldMoved('conversations')
    this.host.announceStarredRecordsChanged(archived)
    return back
  }

  /**
   * Puts back in the archive what a start brought back, when that start failed before it could say
   * so: a conversation never leaves the archive in silence. Only `back` itself, still pending: a
   * start that rode another's never touches the other's.
   */
  putBackWhatAFailedStartBroughtBack(sessionId: string, back: BringingBack): void {
    if (this.host.bringingBack().get(sessionId) !== back) return
    this.host.bringingBack().delete(sessionId)
    try {
      for (const [conversation, at] of back.archivedAt) this.host.archived().add([conversation], at)
      this.host.moveTheListing()
      this.host.moveThePersons()
    } catch (error) {
      console.warn(
        `runtime host could not put ${sessionId} back in the archive after its start failed: ${errorMessage(error)}`,
      )
    }
    this.host.theWorldMoved('conversations')
    this.host.announceStarredRecordsChanged(back.archivedAt.keys())
  }

  finishItsReturnFromTheArchive(sessionId: string): string | undefined {
    const back = this.host.bringingBack().get(sessionId)
    if (back === undefined) return undefined
    this.host.bringingBack().delete(sessionId)
    this.carryOnAfterTheStop(back.others, NEWER_WORDS_AFTER_THE_ARCHIVE)
    return back.saying
  }

  /**
   * The archived conversations that come back together with `sessionId`: the tree of the highest
   * archived conversation above it, or its own, as an archive took them out together.
   */
  private theArchivedTreeOf(sessionId: string): string[] {
    let top = sessionId
    for (
      let parent = this.deps.store.parentOf(top);
      parent !== null && this.host.archived().has(parent);
      parent = this.deps.store.parentOf(parent)
    ) {
      top = parent
    }
    return this.deps.store
      .conversationTree(top)
      .filter((conversation) => this.host.archived().has(conversation))
  }

  /**
   * Carries on with conversations an archive or a delete stopped, as a stop would have: each wakes
   * as its plan says ({@link armItsWakeUp}), one that holds messages from its stop is started to
   * send them, and a service looks at its queue again. `earlierWordsEndBecause` ends the words an
   * earlier stop held about its jobs.
   */
  carryOnAfterTheStop(conversations: readonly string[], earlierWordsEndBecause: string): void {
    for (const conversation of conversations) {
      try {
        this.host.armItsWakeUp(conversation, Promise.resolve(), earlierWordsEndBecause)
      } catch (error) {
        console.warn(`runtime host could not arm ${conversation}'s wake-up: ${errorMessage(error)}`)
      }
    }
    for (const conversation of conversations) {
      void this.startToSendWhatItHeld(conversation, null)
      this.host.aServiceMayTakeItsNext(conversation)
    }
  }

  /**
   * Stops every conversation of a tree as the app stops one, all at once, and forgets each one's
   * wake-up. Every one is on its way out before any stop is awaited, so a notice one stop sends
   * finds the others closing rather than starting one.
   */
  async stopTheTree(tree: readonly string[]): Promise<void> {
    const stops = tree.map((conversation) => {
      this.host.forgetItsWakeUp(conversation)
      let stop: Promise<void>
      try {
        stop = this.host.close(conversation, THE_APP_ITSELF)
      } catch (error) {
        stop = Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
      return stop.catch((error: unknown) => {
        console.warn(`runtime host could not stop ${conversation}: ${errorMessage(error)}`)
      })
    })
    await Promise.all(stops)
  }
}
