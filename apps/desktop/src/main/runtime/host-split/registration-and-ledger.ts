import type { PickOnItsWay } from '../../../shared/agent-state-contracts'
import type { LaunchedAgent } from '../../agent-launch'
import type { RuntimeHostDeps } from '../host-dependencies'
import { NOTHING_IN_THE_BACKGROUND, NOTHING_SCHEDULED } from '../../../shared/agent-state'
import type { LeadInFront } from '../../../shared/human-answer-contracts'
import type { KeptPromptStart, SessionInstructions } from '../../../shared/instruction-contracts'
import type { ReportedModel } from '../../../shared/model-choice-contracts'
import type {
  ProviderConfigInfo,
  RuntimeChangeMessage,
  RuntimeEventMessage,
} from '../../../shared/runtime-ipc'
import type { WhatALaunchGave } from '../../../shared/what-this-agent-was-given'
import type { HandedOnTheServer } from '../../remote-server/files'
import type { PreparedBuiltInSkills } from '../../skills/prepare-built-in-skills'
import { BeingDoneTracker } from '../being-done'
import { THE_APP_ITSELF, type RuntimeEventSink, type Caller } from '../conversation-caller'
import { CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import { promptUpdatesFor } from '../kept-prompt-start'
import { createLaunchRegistry } from '../launch-registry'
import { LivenessTracker } from '../liveness'
import { RecordWriteFailed } from '../record-write'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { ProviderLimitDisclosure, SessionEnding } from '../session-disclosures'
import { SessionUnavailable } from '../session-unavailable'
import type { ExplicitStopNotice } from '../stop-turn'
import { EMPTY_TURN_BLOCK } from '../turn-block-changes'
import type { AQuestionAStopEnded } from '../turn-origin'
import { WorkAncestryRead } from '../work-ancestry'
import type { OneLook } from './answer-reads'
import { type HostedSession, livenessFor, NO_INSTRUCTIONS } from './hosted-session'
import type { SessionSlot } from './session-slot'
import type { WakeUp } from './wakes-and-restarts'
import type { SessionHandle } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import { nextConnectionPick } from '../host-connections'

/** What RegistrationAndLedger reaches in RuntimeHost, each read only when called. */
interface RegistrationHost {
  thePickOnItsWay(sessionId: string): PickOnItsWay | null
  deliveryFailures(): { session: HostedSession; errors: RecordWriteFailed[] } | null
  launches(): ReturnType<typeof createLaunchRegistry>
  livesWithUnrecordedWrites(): WeakSet<HostedSession>
  lookingAtItsRecord(): Map<string, Map<string, OneLook>>
  observedLedgerWrites(): WeakMap<HostedSession, object>
  ownedWaits(): Set<{ readonly ownerId: string; released: boolean }>
  providerFailedWith(): Map<string, string>
  providerLimitFacts(): CurrentProviderLimitFacts
  providerLimitLives(): Map<string, { readonly provider: Provider; readonly life: object }>
  slots(): Map<string, SessionSlot>
  livenessChanged(): void
  wakeUps(): Map<string, WakeUp>
  now(): number
  close(sessionId: string, by: Caller): Promise<void>
  emit(session: HostedSession, message: RuntimeEventMessage): void
  askedAtTheClose(id: string): HostedSession['askedAtTheClose']
  explicitNoticeFromItsLastTurn(id: string): ExplicitStopNotice | null
  finalize(session: HostedSession, ending: SessionEnding): Promise<void>
  forgetItsWakeUp(conversation: string): void
  identityOf(session: HostedSession): Promise<string | null>
  /** Whose sign-in it runs on is learned, for the line about the account before. */
  aLifeStarted(session: HostedSession): void
  itsStartWasMade(conversation: string, wakeUp: WakeUp | undefined): void
  letGoOfJobsItNeverRestored(session: HostedSession, until: number): void
  limitAccountOf(conversation: string, at: number): string | null
  moveTheListing(): void
  providerLimitDisclosures(session: HostedSession): ProviderLimitDisclosure
  pumpEvents(session: HostedSession): Promise<void>
  recordLimitAccount(session: HostedSession): void
  release(slot: SessionSlot): void
  stateMayHaveMoved(conversation: string): void
  stopLooking(sessionId: string, ownerId: string): void
  takeWhatItHolds(holder: string): void
  tellAboutWorkItGaveOut(session: HostedSession): void
  theQuestionsTheStopOfItsLastTurnEnded(sessionId: string): AQuestionAStopEnded[]
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatWasReported(sessionId: string): { reported?: ReportedModel }
  whenAPersonLastWroteIn(sessionId: string): number | null
  record(session: HostedSession, write: () => void, table?: string): void
  rememberLedgerOrdinal(session: HostedSession, ordinal: number): void
  showWriteFailure(session: HostedSession, error: RecordWriteFailed): void
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
}

type RegistrationDeps = Pick<RuntimeHostDeps, 'liveness' | 'store' | 'turnsTheAppCut'>

/** Building and registering one session, writing its records, and closing a window's sessions. */
export class RegistrationAndLedger {
  constructor(
    private readonly readDeps: () => RegistrationDeps,
    private readonly host: RegistrationHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): RegistrationDeps {
    return this.readDeps()
  }

  register(
    slot: SessionSlot,
    options: {
      id: string
      provider: Provider
      cwd: string
      providerHome: string
      profileId: string
      /** The provider's notes folder and what it held as this life began. */
      memoryNotes: ReturnType<LaunchedAgent['afterStart']>['memoryNotes']
      /** For a conversation on a server: its folders' last reading, there. */
      configNow?: () => ProviderConfigInfo
      readSavedMethods: LaunchedAgent['readSavedMethods']
      connection: ProviderConnection
      renewal?: HostedSession['renewal']
      /** Present when the program runs on a server ({@link HostedSession.handedOnTheServer}). */
      handedOnTheServer?: HandedOnTheServer
      createdApprovalMode: 'ask' | 'auto'
      handle: SessionHandle
      sink: RuntimeEventSink
      startingOrdinal: number
      continuesARecording: boolean
      /** Where the life met again on its server began: it kept running while the app was away. */
      reattachedLifeFrom?: number
      instructions?: SessionInstructions
      builtInSkills?: PreparedBuiltInSkills
      firstTurnLead?: string
      leadOwed?: { readonly text: string; readonly is: LeadInFront['is'] } | null

      launchGave?: WhatALaunchGave | null
      promptStart?: KeptPromptStart
      restorePromptUpdates?: boolean
      retainedPromptBaseline?: HostedSession['promptStartBaseline']
      onRegistered?: (session: HostedSession) => void
    },
  ): HostedSession {
    const { id, provider, handle, sink } = options
    const promptStartBaseline = options.retainedPromptBaseline ?? {
      ordinal: options.startingOrdinal - 1,
      updates:
        options.promptStart && 'updates' in options.promptStart
          ? options.promptStart.updates
          : undefined,
    }
    const alreadyTold = this.deps.store.workReportedTo(id)
    this.host.providerFailedWith().delete(id)
    const wakeUp = this.host.wakeUps().get(id)
    const woken = wakeUp?.level ?? null
    /** Whether the link to its server is lost, as the lists were last told. */
    let away = false
    const session: HostedSession = {
      ...(options.handedOnTheServer === undefined
        ? {}
        : { handedOnTheServer: options.handedOnTheServer }),
      currentProviderLimits: () => this.host.providerLimitDisclosures(session),
      nextConnectionPick: () => nextConnectionPick(this.deps, id, session.connection),
      thePickOnItsWay: () => this.host.thePickOnItsWay(id),
      id,
      provider,
      cwd: options.cwd,
      providerHome: options.providerHome,
      ...(options.configNow ? { configNow: options.configNow } : {}),
      readSavedMethods: options.readSavedMethods,
      profileId: options.profileId,
      connection: options.connection,
      renewal: options.renewal,
      instructions: options.instructions ?? NO_INSTRUCTIONS,
      ...(options.builtInSkills ? { builtInSkills: options.builtInSkills } : {}),
      createdApprovalMode: options.createdApprovalMode,
      lastAgentInfo: '',
      lastReported: '',
      reportedBefore: this.host.whatWasReported(id).reported ?? null,
      lastDisclosures: '',
      planAsRecorded: handle.settings.planMode.effective,
      handle,
      // Carried from the reservation rather than opened here (070): this is the SAME launch, and
      // opening a second one would be the very thing the module refuses — ownership recorded after
      // the spawn instead of before it.
      launch: slot.launch,
      sink,
      ordinal: options.startingOrdinal,
      liveFrom: options.continuesARecording
        ? (options.reattachedLifeFrom ?? options.startingOrdinal)
        : null,
      lifeSince: slot.since,
      pump: Promise.resolve(),
      closing: null,
      stopping: null,
      terminated: null,
      finalizing: null,
      staleEventReported: false,
      commands: null,
      askingForCommands: null,
      firstTurnLead:
        options.leadOwed === undefined
          ? (options.firstTurnLead ?? null)
          : (options.leadOwed?.text ?? null),
      firstTurnLeadIs: options.leadOwed?.is ?? 'whole',
      leadJustHandedOver: null,

      lifeLead: options.firstTurnLead ?? null,

      launchGave: options.launchGave ?? null,
      promptStart: options.promptStart,
      promptStartBaseline,
      wordsJustHandedOver: null,
      wordsItWasHandedFor: [],
      latestContext: null,
      memoryNoteDir: options.memoryNotes.dir,
      // A store that cannot be listed at registration seeds EMPTY and publishes nothing, because
      // `turnOpened` is false until this session sends a turn — see `recordMemoryNotes`.
      memoryNotes: options.memoryNotes.names,
      memoryNotesListedAtOpening: false,
      turnOpened: false,
      itsTurnDrives: null,
      itsTurnIs: { aPersons: false, names: [] },
      personalHandover: 0,
      personalWorkTurn: null,
      aPersonsWordsOpenedIt: false,
      turnsEnded: 0,
      moveRequestTurn: null,
      moveRequestRowPending: false,
      moveRequestHandoff: null,
      aPersonLastWroteAt: options.continuesARecording ? this.host.whenAPersonLastWroteIn(id) : null,
      turnBlockSnapshot: {
        ...EMPTY_TURN_BLOCK,
        promptUpdates: options.restorePromptUpdates
          ? promptUpdatesFor(this.deps.store, id, promptStartBaseline)
          : promptStartBaseline.updates,
      },
      pendingTurnBlock: null,
      finishedSinceItsLastTurn: [],
      lastStopEnded: [],
      stopEndedUntold: [],
      stopEndedSaid: 0,
      explicitStopNotice: options.continuesARecording
        ? this.host.explicitNoticeFromItsLastTurn(id)
        : null,
      explicitStopSaid: null,
      noticesForItsNextInput: [],
      questionsAStopEndedUntold: options.continuesARecording
        ? this.host.theQuestionsTheStopOfItsLastTurnEnded(id)
        : [],
      questionsAStopEndedSaid: 0,
      askedAtTheClose: options.continuesARecording ? this.host.askedAtTheClose(id) : null,
      askedAtTheCloseSaid: false,
      whenATurnEnds: [],
      itsWorkWasReadBeforeItsWords: false,
      // Nothing has been sent, which is not the same as "ordinal 0 has been sent" — a resumed
      // session starts its counter part-way through a ledger it has published none of (320).
      workAncestry: new WorkAncestryRead(),
      workAncestryAfter: -1,
      sentOrdinal: null,
      // A session opens with nothing waiting: queueing needs a running turn and a user, and a
      // freshly registered session has had neither (077).
      mailbox: [],
      toldAboutStall: new Set(alreadyTold),
      telling: Promise.resolve(),
      flushing: null,
      holdingQueue: 0,
      cancelsThatStopNothing: new Set(),
      openCards: new Map(),
      answersWithoutWord: new Map(),
      stopStillAsked: null,
      handingOver: [],
      inputsNotYetTaken: 0,
      liveness: new LivenessTracker(() => {
        this.host.livenessChanged()
        const isAway = session.liveness.current.state === 'disconnected'
        if (isAway !== away) {
          away = isAway
          this.host.stateMayHaveMoved(id)
        }
        if (session.sink.alive) {
          session.sink.sendLiveness({ sessionId: id, liveness: livenessFor(session) })
        }
      }, this.deps.liveness),
      beingDone: new BeingDoneTracker(this.host.now()),
      background: NOTHING_IN_THE_BACKGROUND,
      scheduled: woken ?? NOTHING_SCHEDULED,
      levelWritten: null,
      providerSpokeOfItsJobs: false,
      toolCallsNamed: new Map(),
    }
    if (this.host.slots().get(id) !== slot) {
      throw new SessionUnavailable(
        'lost-its-place',
        `session ${id} lost its reservation while its provider was starting`,
      )
    }
    this.host.rememberLedgerOrdinal(session, session.ordinal - 1)
    slot.session = session
    slot.phase = 'live'
    if (this.deps.turnsTheAppCut !== undefined) void this.host.identityOf(session)
    this.host.aLifeStarted(session)
    const life = {}
    this.host.providerLimitLives().set(id, { provider, life })
    this.host.moveTheListing()
    this.host
      .providerLimitFacts()
      .begin(
        id,
        life,
        provider,
        !options.continuesARecording,
        this.host.limitAccountOf(id, session.lifeSince),
      )
    this.host.recordLimitAccount(session)
    this.host.forgetItsWakeUp(id)
    this.host.itsStartWasMade(id, wakeUp)
    if (wakeUp !== undefined && wakeUp.holdFor !== null) {
      this.host.letGoOfJobsItNeverRestored(session, wakeUp.holdFor)
    }
    this.host.stateMayHaveMoved(id)
    try {
      options.onRegistered?.(session)
    } catch (error) {
      void this.host.finalize(session, 'stream-failed')
      throw error
    }
    this.host.theWorldMoved('conversations')
    this.host.theWorldMoved('agents')
    this.host.takeWhatItHolds(id)
    // Start pumping only once the session is registered, so an event that arrives
    // synchronously can still be addressed to a session the host knows about.
    session.pump = this.host.pumpEvents(session)
    if (options.reattachedLifeFrom === undefined) this.host.tellAboutWorkItGaveOut(session)
    return session
  }

  /** A failed write ends this operation; the next operation still gets its own attempt. */
  record(session: HostedSession, write: () => void, table = 'events'): void {
    this.host.writeRecord(session.id, table, write)
  }

  /** {@link record} for an awaited command, which keeps its own transaction. */
  async recordCommand(
    session: HostedSession,
    command: () => Promise<void>,
    table = 'events',
    saying?: string,
  ): Promise<void> {
    try {
      await command()
    } catch (error) {
      throw this.failedWrite(session.id, table, error, saying)
    }
  }

  writeRecord<T>(sessionId: string, table: string, write: () => T): T {
    try {
      return this.deps.store.atomically(write)
    } catch (error) {
      throw this.failedWrite(sessionId, table, error)
    }
  }

  /** Says a failed write where it happened, once, and gives what the caller throws. */
  failedWrite(
    sessionId: string,
    table: string,
    error: unknown,
    saying?: string,
  ): RecordWriteFailed {
    if (error instanceof RecordWriteFailed) return error
    const failed = new RecordWriteFailed(error, saying)
    const code = (error as { code?: string } | null)?.code ?? 'unknown'
    const said = errorMessage(error).replace(/[\r\n]+/g, ' ')
    console.warn(
      `runtime write failed: session=${sessionId} table=${table} code=${code} error=${said}`,
    )
    const session = this.host.slots().get(sessionId)?.session
    if (session != null) {
      this.host.livesWithUnrecordedWrites().add(session)
      if (this.host.deliveryFailures()?.session === session)
        this.host.deliveryFailures()!.errors.push(failed)
      else this.host.showWriteFailure(session, failed)
    }
    return failed
  }

  showWriteFailure(session: HostedSession, error: RecordWriteFailed): void {
    if (!session.sink.alive) return
    this.host.emit(session, {
      sessionId: session.id,
      ordinal: session.ordinal++,
      at: this.host.now(),
      event: { type: 'error', message: error.message, fatal: false },
    })
  }

  /** Refresh only after a write the live allocator has not already accounted for. */
  takeLedgerOrdinal(session: HostedSession): number {
    let ordinal = session.ordinal
    const stamp = this.deps.store.lastOrdinalWrite(session.id)
    if (this.host.observedLedgerWrites().get(session) !== stamp) {
      this.host.record(session, () => {
        ordinal = Math.max(ordinal, this.deps.store.nextOrdinal(session.id))
      })
      if (stamp !== undefined) this.host.observedLedgerWrites().set(session, stamp)
    }
    session.ordinal = ordinal + 1
    return ordinal
  }

  /** A successful own append already advanced this counter; another writer still invalidates it. */
  rememberLedgerOrdinal(session: HostedSession, ordinal: number): void {
    const stamp = this.deps.store.lastOrdinalWrite(session.id)
    if (stamp?.ordinal === ordinal) this.host.observedLedgerWrites().set(session, stamp)
  }

  async closeSessionsForOwner(ownerId: string, ending?: 'it-comes-back'): Promise<void> {
    for (const waiting of this.host.ownedWaits()) {
      if (waiting.ownerId === ownerId) waiting.released = true
    }
    for (const sessionId of [...this.host.lookingAtItsRecord().keys()]) {
      this.host.stopLooking(sessionId, ownerId)
    }
    const owned: SessionSlot[] = []
    for (const slot of this.host.slots().values()) {
      if (slot.ownerId !== ownerId) continue
      if (slot.session === null) {
        owned.push(slot)
        continue
      }
      if (slot.bornWithoutASurface || ending === 'it-comes-back') this.host.release(slot)
      else owned.push(slot)
    }
    // The window is leaving: stopping these conversations must not enrol it as looking at them.
    for (const slot of owned) if (slot.session !== null) slot.session.itsWindowLeft = true
    await Promise.all(owned.map((slot) => this.host.close(slot.id, THE_APP_ITSELF)))
  }

  /**
   * 🔴 **Has a quit begun?** (273 §1, from `272` finding 1.)
   *
   * ⚑ **Not a new fact, and deliberately not a new flag.** *"The app is shutting down"* already
   * lives in one bit — the launch registry's `closed` — and everything that refuses during a quit
   * reads it: {@link reserve}'s `shutting-down`, {@link providerModels}' *"the providers were not asked"*,
   * {@link checkProviderAuth}'s `unknown`, and the registry's own `refuse`. This getter publishes
   * that bit so the renderer→main boundary can consult it too, which is the one place that never
   * did — see `DURING_A_QUIT` in `runtime/ipc.ts`. A second flag would be a second answer to one
   * question, and the two would eventually disagree about when a quit started.
   *
   * ⛔ **Its ORDER against the database close is the whole of `273`.** `272` measured two clean
   * quits in which the renderer's session-list refreshes reached SQLite AFTER `close its database`
   * and threw better-sqlite3's `The database connection is not open`. `app-lifetime.ts` runs its
   * steps in order — `close its sessions` is the SECOND and `close its database` is the LAST (the
   * fourth, or the fifth since `744`'s `keep its unsent drafts` sits between them) —
   * and {@link closeAll}'s first statement is the line that sets this, before anything is awaited.
   * So this is `true` two whole steps before the connection goes. ⚠️ A door that shut *alongside*
   * the close, or inside it, would leave exactly the race `272` reported.
   */
  get closing(): boolean {
    return this.host.launches().closed
  }
}
