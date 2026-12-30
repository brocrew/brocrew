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
import { onAServer, type Provider } from '@brobot2/shared'
import type { ArchivedConversations } from '../../archived-file'
import type { ReopenQueue } from '../reopen-queue'
import type { RuntimeChangeMessage, RuntimeEventMessage } from '../../../shared/runtime-ipc'
import type { LinkAnswers } from '../link-answers'
import type { PieceRow } from '../../../shared/task-contracts'
import type { QueuedMessage } from '../queued-message'
import type { SessionSlot } from './session-slot'
import type { LaunchRegistry } from '../launch-registry'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionStore } from '../../db/session-store'
import type { SessionLives } from '../../database/index'
import { whichServerStarted } from '../host-connections'
import type { WakeUpArming } from './wake-up-arming'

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
  armItsWakeUp: WakeUpArming['armItsWakeUp']
  armItsWakeUpAtItsStop(session: HostedSession): void
  /** Starts it for the words its stop held, once its server is back. */
  startOnceItsServerIsBack(sessionId: string): void
  aServiceMayTakeItsNext(conversation: string): void
  close(sessionId: string, by: Caller): Promise<void>
  /** Whether its server gives no answer now, and closes it once it is back; `false` for one here. */
  closesOnceItsServerIsBack(sessionId: string): Promise<boolean> | false
  copyHomeWhenIdle(provider: Provider, key: string): Promise<void>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  forgetItsWakeUp(conversation: string): void
  handOnWhatItHeld(session: HostedSession): void
  hasRunnableMessagesWaitingIn(sessionId: string): boolean
  startsATurn(sessionId: string, held: readonly QueuedMessage[]): boolean
  moveTheListing(): void
  moveThePersons(): void
  now(): number
  recordItsMissingSessionWake(conversation: string): void
  /** The window that has it open holds it no longer; it runs on. */
  release(slot: SessionSlot): void
  recordCommand(session: HostedSession, command: () => Promise<void>, table?: string): Promise<void>
  sessionLives(): SessionLives
  settleTheNoticesFor(session: HostedSession): void | Promise<void>
  stateMayHaveMoved(conversation: string): void
  stopProvider(session: HostedSession): Promise<boolean>
  tellAskersTheirAnswererWasArchived(answerers: readonly string[]): void
  tellWhoeverGaveTheWork(holder: string): void
  theWorldMoved(what: RuntimeChangeMessage['what'], stopped?: string): void
  announceStarredRecordsChanged(ids: Iterable<string>): void
  stopTheTree(tree: readonly string[]): Promise<void>
  aLaunchThatWroteNothing(session: HostedSession, ending: SessionEnding): string | null
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void
  keepLookingWhenItStops(sessionId: string, sink: RuntimeEventSink): void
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
    try {
      this.host.handOnWhatItHeld(session)
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) throw error
    }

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
            stopped ? 'ended' : 'unknown',
            this.host.now(),
            // A launch its provider never named and no turn went into: its next start is a first
            // start, as a first message's is. Let go in the same write that ends the session.
            this.host.aLaunchThatWroteNothing(session, ending),
          )
          if (abandoned) {
            console.warn(`runtime session ${session.id}: a turn was still open (${ending})`)
          }
        },
        'provider_session,turn,events',
      )
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) throw error
    }

    void this.host.settleTheNoticesFor(session)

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
    if (session.itsWindowLeft !== true) this.host.keepLookingWhenItStops(session.id, session.sink)
    void Promise.resolve(session.terminated).then(
      () => this.host.copyHomeWhenIdle(session.provider, sessionSignInKey(session)),
      () => undefined,
    )
    this.host.waitAsLastRead().delete(session.id)
    this.host.workOutAsLastRead().delete(session.id)
    this.host.owedAsLastRead().delete(session.id)
    this.host.stateMayHaveMoved(session.id)
    this.host.theWorldMoved('conversations', session.id)
    this.host.announceTheWorkItHolds(session.id)
    this.host.launches().finish(session.launch, session.terminated ?? undefined)
    const startsForWhatItHeld = (): boolean =>
      this.host
        .heldAtAStop()
        .get(session.id)
        ?.some(
          (queued) =>
            isRunnableHeldMessage(queued) &&
            queued.authorship.appNotice !== 'a-scheduled-job-that-will-not-run',
        ) === true &&
      !this.host.signInStops().has(session) &&
      session.diedOnAStaleSignIn !== true
    // Out of reach, its server says nothing of the stop until it is back.
    const startsOnceItsServerIsBack = (): void => {
      if (
        onAServer(session.connection) &&
        startsForWhatItHeld() &&
        !this.host.signInRestarts().has(session)
      )
        this.host.startOnceItsServerIsBack(session.id)
    }
    if (!stopped) startsOnceItsServerIsBack()
    void Promise.resolve(session.terminated).then(() => {
      if (startsForWhatItHeld()) {
        const start = (): Promise<void> => this.startForWhatItHeld(session)
        return this.host.signInRestarts().has(session)
          ? this.host.signInReopens().run(start)
          : start()
      }
    }, startsOnceItsServerIsBack)
    this.host.armItsWakeUpAtItsStop(session)
  }

  async startForWhatItHeld(session: HostedSession): Promise<void> {
    const watching = session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
    await this.startToSendWhatItHeld(session.id, watching)
  }

  /** {@link startForWhatItHeld} by id, onto `watching` or no window. */
  async startToSendWhatItHeld(sessionId: string, watching: RuntimeEventSink | null): Promise<void> {
    try {
      if (this.host.launches().closed || this.host.paused()) return
      if (!this.whatItHoldsStartsIt(sessionId)) return
      await this.host.ensureRunning(sessionId, watching)
    } catch (error) {
      console.warn(
        `runtime host could not start ${sessionId} for the messages it held: ${errorMessage(error)}`,
      )
      if (theProviderLostIt(error)) this.host.recordItsMissingSessionWake(sessionId)
    } finally {
      this.host.reopeningForWhatWaited().delete(sessionId)
      this.host.reopeningForApprovedTools().delete(sessionId)
    }
  }

  /**
   * Whether a stopped conversation starts for what it holds. An archived one keeps it until it is
   * brought back. Only words that drive a turn start it; notices and a new brief wait for its next
   * input.
   */
  whatItHoldsStartsIt(sessionId: string): boolean {
    return (
      !this.keptStopped(sessionId) &&
      (this.host.startsATurn(sessionId, this.host.heldAtAStop().get(sessionId) ?? []) ||
        this.host.hasRunnableMessagesWaitingIn(sessionId))
    )
  }

  /** Whether nothing may start this conversation: it is archived, or being archived or deleted. */
  keptStopped(sessionId: string): boolean {
    return this.host.archived().has(sessionId) || this.host.settingAside().has(sessionId)
  }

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

  /** Prepares restoration rows; the caller's transaction decides whether to append them. */
  prepareArchiveRestoration(conversation: string, restoredAt: number) {
    const archivedAt = this.host.archived().archivedAt(conversation)
    return archivedAt === null
      ? []
      : this.archivedWaitStatuses(conversation, archivedAt, restoredAt)
  }

  /** The status rows a conversation's return from the archive writes. */
  private archivedWaitStatuses(conversation: string, archivedAt: number, restoredAt: number) {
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

  /** An archived one whose server is away is closed there as soon as its server is met again. */
  async stopTheTree(tree: readonly string[]): Promise<void> {
    await Promise.all(
      tree.map(async (conversation) => {
        this.host.forgetItsWakeUp(conversation)
        try {
          const later =
            this.host.settingAside().get(conversation) === 'archive' &&
            this.host.closesOnceItsServerIsBack(conversation)
          if (later === false || !(await later)) {
            await this.host.close(conversation, THE_APP_ITSELF)
            return
          }
          const slot = this.host.slots().get(conversation)
          if (slot === undefined) return
          // Another window that has it open hears of its end there, and lets go of it then.
          if (slot.session !== null)
            this.host.keepLookingWhenItStops(conversation, slot.session.sink)
          this.host.release(slot)
        } catch (error) {
          console.warn(`runtime host could not stop ${conversation}: ${errorMessage(error)}`)
        }
      }),
    )
  }
}
