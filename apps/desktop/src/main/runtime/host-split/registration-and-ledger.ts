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
  wakeUps(): Map<string, WakeUp>
  now(): number
  close(sessionId: string, by: Caller): Promise<void>
  emit(session: HostedSession, message: RuntimeEventMessage): void
  explicitNoticeFromItsLastTurn(id: string): ExplicitStopNotice | null
  finalize(session: HostedSession, ending: SessionEnding): Promise<void>
  forgetItsWakeUp(conversation: string): void
  identityOf(session: HostedSession): Promise<string | null>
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
  takeLedgerOrdinal(session: HostedSession): number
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

  /**
   * Build, register and start pumping one session. Shared by start and resume so the
   * two paths cannot drift: the only differences between them are where the handle
   * came from and which ordinal the ledger continues at.
   */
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
      connection: ProviderConnection
      renewal?: HostedSession['renewal']
      /** Present when the program runs on a server ({@link HostedSession.handedOnTheServer}). */
      handedOnTheServer?: HandedOnTheServer
      createdApprovalMode: 'ask' | 'auto'
      handle: SessionHandle
      sink: RuntimeEventSink
      startingOrdinal: number
      /**
       * 🔴 **Whether this registration CONTINUES a recorded conversation** (653) — a reopen, as
       * opposed to a conversation's first launch.
       *
       * ⛔ **A flag and not a second ordinal**, so the life's start is {@link startingOrdinal} and
       * nothing else: one number, read once. ⚠️ **Required, and it is the REOPEN it protects**: left
       * optional, a forgotten flag would read as a first life — right for a create by accident, and
       * exactly wrong for a reopen, which would hand every window a conversation whose previous life
       * nobody corrects.
       */
      continuesARecording: boolean
      reattachingServerSession?: true
      /** What this launch appended, when anything did (158). Absent ⇒ nothing was appended. */
      instructions?: SessionInstructions
      builtInSkills?: PreparedBuiltInSkills
      /**
       * ⚑ **D-024 · R1 — what this life's first turn carries in front of it**
       * ({@link HostedSession.firstTurnLead}). Absent ⇒ nothing is owed.
       */
      firstTurnLead?: string
      /**
       * ⚑ **W4.179 — what a reopened Codex thread still owes, when it already holds some of it**
       * (`codex-lead.ts`): `null` — nothing; the sections that changed; or absent — the whole
       * {@link firstTurnLead}. ⚑ {@link firstTurnLead} stays the life's whole text, owed again after
       * a compaction ({@link HostedSession.lifeLead}).
       */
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
    // 🔴 **What this conversation has already been TOLD, off its own ledger** (404) — see
    // {@link HostedSession.toldAboutStall} and {@link WorkStallTold}.
    //
    // ⛔ **`400` read `tasksOf(id)` here and that is the wrong ledger.** It seeded the set with every
    // task this conversation was CARRYING in `stalled`, on the reading that *"the parent was told
    // then or it was not"* — and for {@link TaskStallCause.app_restarted} it provably was not: that
    // row is written by `SessionStore.settleRestartedWork` at construction, when nothing is running.
    // ⚑ So the seed marked as told the one cause nobody can have been told about, and `402` measured
    // it live (F6, row 15).
    //
    // ⚠️ A store that cannot be read answers an empty set, which seeds nothing and costs at most one
    // duplicate notice; it never costs a fact.
    const alreadyTold = this.deps.store.workReportedTo(id)
    // ⚑ **D-017** — a new life: what an earlier one failed with is not this one's.
    this.host.providerFailedWith().delete(id)
    // ⚑ **D-029 · R4 — a stopped conversation's wake-up is what its next life begins from**, whoever
    // starts it.
    const wakeUp = this.host.wakeUps().get(id)
    const woken = wakeUp?.level ?? null
    const session: HostedSession = {
      ...(options.handedOnTheServer === undefined
        ? {}
        : { handedOnTheServer: options.handedOnTheServer }),
      currentProviderLimits: () => this.host.providerLimitDisclosures(session),
      nextConnectionPick: () => nextConnectionPick(this.deps, id, session.connection),
      id,
      provider,
      cwd: options.cwd,
      providerHome: options.providerHome,
      ...(options.configNow ? { configNow: options.configNow } : {}),
      profileId: options.profileId,
      connection: options.connection,
      renewal: options.renewal,
      // ⚠️ **`NO_INSTRUCTIONS`, never a fabricated one.** A host with no reader appended nothing,
      // and the empty value says exactly that — the UI renders nothing at all for it, which is the
      // difference between "we injected nothing" and "we did not say".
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
      liveFrom: options.continuesARecording ? options.startingOrdinal : null,
      lifeSince: slot.since,
      pump: Promise.resolve(),
      closing: null,
      stopping: null,
      terminated: null,
      finalizing: null,
      staleEventReported: false,
      // ⚑ **708 · nobody has told this life anything yet** — see {@link HostedSession.commands}.
      commands: null,
      askingForCommands: null,
      // ⚑ **D-024 · R1** — see {@link HostedSession.firstTurnLead}. ⚑ **W4.179** — a reopened
      // Codex thread owes only what it does not hold ({@link HostedSession.firstTurnLeadIs}).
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
      // ⛔ **Seeded here, before the pump starts.** A store that already holds fifty notes must not
      // report fifty of them the first time this session ends a turn — every one of those was
      // written before this conversation existed. The empty set is what a fresh profile has, and it
      // is also what an unreadable store reads as (`noteNamesIn`).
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
      // 🔴 **Seeded from the LEDGER, not empty** (400, corrected by 404). ⛔ Telling a parent again
      // on every resume would make the notice a function of how often somebody reopened the app —
      // `400`'s reason, unchanged. ⚑ What moved is WHICH ledger answers it: this conversation's own
      // rows saying it was told, rather than another conversation's rows saying its work stalled.
      // ⚠️ This is a de-duplicator and never the mechanism — the durable fact is the derived row,
      // and `list_tasks` is the door that never depends on anybody having been listening.
      toldAboutStall: new Set(alreadyTold),
      // ⚑ **Nothing is owed to a conversation that has just come up** — see
      // {@link HostedSession.telling}.
      telling: Promise.resolve(),
      flushing: null,
      holdingQueue: 0,
      // ⚑ **723** — see {@link HostedSession.cancelsThatStopNothing} and {@link HostedSession.stopStillAsked}.
      cancelsThatStopNothing: new Set(),
      openCards: new Map(),
      stopStillAsked: null,
      handingOver: [],
      liveness: new LivenessTracker(() => {
        // ⚠️ **This publishes and decides nothing durable** (400). `398` hung a ledger write off this
        // callback — a silence window becoming a task state — and HO-018 §2.2 withdrew the criterion
        // behind it: *"record last activity and show it. No automatic state change."* ⛔ Showing it
        // is exactly what this line does, and it is now all it does.
        //
        // The PID is attached at PUBLISH time, not captured once: a Codex child that dies clears
        // its own `pid`, so the line stops claiming a process that is gone (076).
        //
        // ⚠️ **`session.sink`, not the captured `sink`** (100). Read off the closure, this was the
        // one publisher that would not follow a re-attach — the events would move to the surface
        // that asked for them and the liveness line would keep going to the one that had let go.
        // Safe to name `session` here: `LivenessTracker`'s constructor never calls its callback, so
        // nothing reads this binding before it is assigned.
        if (session.sink.alive) {
          // ⚠️ **`livenessFor(session)`, not a literal built from `liveness` and a partial session**
          // (149). The tracker has already stored this value — `current` IS `liveness` here — and the
          // one projection is what stops this publication from being a shorter one. See
          // {@link livenessFor} for what the short version cost.
          session.sink.sendLiveness({ sessionId: id, liveness: livenessFor(session) })
        }
      }, this.deps.liveness),
      // ⚑ **575 · the moment this session was registered is the moment it has been SILENT since**
      // — see {@link ConversationAtWork.since}, and {@link BeingDoneTracker} for what it starts at.
      // ⛔ `this.host.now()`, the host's own clock, so a test drives it without sleeping exactly as it
      // drives every other stamp in this class.
      beingDone: new BeingDoneTracker(this.host.now()),
      // ⚑ **D-017 · R11 — nothing stated yet**, so nothing running; ⚑ D-029 · and scheduled, what
      // its wake-up's plan lists, which the provider's first `Stop` restates. ⛔ Without it a start
      // with no message reads idle, and D-018 would stop it before its job fires.
      background: NOTHING_IN_THE_BACKGROUND,
      scheduled: woken ?? NOTHING_SCHEDULED,
      levelWritten: null,
      providerSpokeOfItsJobs: false,
      toolCallsNamed: new Map(),
    }
    // **Completing a reservation, not writing a map entry** (062). It used to be a blind
    // `sessions.set(id, …)`, which is how two concurrent resumes could each overwrite the other's
    // handle and leave whichever finalizer ran first unregistering the survivor.
    if (this.host.slots().get(id) !== slot) {
      // Typed like every other refusal in this class (100, review finding 14): it is thrown from
      // inside `reopenSession`, so it reaches the caller through `resumeSession`'s catch — which
      // passes anything it does not recognise straight through, id and all. One untranslated throw
      // on the path is the whole leak back.
      throw new SessionUnavailable(
        'lost-its-place',
        `session ${id} lost its reservation while its provider was starting`,
      )
    }
    this.host.rememberLedgerOrdinal(session, session.ordinal - 1)
    slot.session = session
    slot.phase = 'live'
    // ⚑ The account this life runs on, asked once now, for a cut of it to be continued on it only.
    if (this.deps.turnsTheAppCut !== undefined) void this.host.identityOf(session)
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
    // ⚑ **D-029 · its wake-up is this life's now**: its stop arms the next — ⚑ the start its plan
    // asked for is made, whoever made it, and noted so it is not made again — ⚑ and what it began
    // from is let go once it is past its time with no word from its provider.
    this.host.forgetItsWakeUp(id)
    this.host.itsStartWasMade(id, wakeUp)
    if (wakeUp !== undefined && wakeUp.holdFor !== null) {
      this.host.letGoOfJobsItNeverRestored(session, wakeUp.holdFor)
    }
    // ⚑ **D-019 · its provider is up**: from here its status and its levels speak.
    this.host.stateMayHaveMoved(id)
    try {
      options.onRegistered?.(session)
    } catch (error) {
      void this.host.finalize(session, 'stream-failed')
      throw error
    }
    // 🔴 **534 · a conversation now EXISTS as far as every list is concerned, so say so.**
    //
    // ⛔ **Here and not at the reservation, and that is the whole placement.** `onRegistered` above
    // is where `store.create` writes the session row — and, through `ensureIdentityRow`'s
    // `INSERT OR IGNORE`, where a launch under a profile name nobody has used before writes the
    // IDENTITY row too. Before this line neither exists: a slot is reserved and no list can see it
    // (`509` measured a launch held at the provider's door as absent from all three).
    //
    // ⚑ **Both subjects, because one write did both** — which is exactly why `RuntimeScreen` has
    // called `refreshAgents()` beside its resumable refresh since `355`. ⛔ The pair is no longer
    // two things a renderer has to remember to do together; it is two announcements from the one
    // place that knows.
    //
    // ⚠️ **This is the line a spawned conversation arrives on.** It is reached whether or not a
    // sink was supplied, and an agent's spawn supplies none — see {@link NO_SURFACE}.
    this.host.theWorldMoved('conversations')
    this.host.theWorldMoved('agents')
    // 🔴 **D-033 · what it holds, as windows have drawn it, before its first row can move it** — see
    // {@link takeWhatItHolds}.
    this.host.takeWhatItHolds(id)
    // Start pumping only once the session is registered, so an event that arrives
    // synchronously can still be addressed to a session the host knows about.
    session.pump = this.host.pumpEvents(session)
    // 🔴 **And now that there is somewhere to tell it, tell it** (404, criterion 4) — see
    // {@link tellAboutWorkItGaveOut}.
    //
    // ⛔ **BELOW `slot.phase = 'live'`, because it delivers through `queueMessage`**, which asks
    // {@link requireToCommand} for this very session; above that line it would be refused for a
    // conversation that is right here. ⚑ **And below the pump for the ordinary reason**: a notice
    // that goes straight out is a turn, and a turn wants its stream being read.
    //
    // ⚠️ **Every registration, not only a resume.** A conversation that has never given work out
    // reads no rows at all — `piecesGivenBy` reads its candidates off `work` by giver — so the
    // ordinary case costs one index probe, and making it a resume-only line would be a rule about how the
    // conversation happened to come up rather than about what it is owed.
    if (!options.reattachingServerSession) this.host.tellAboutWorkItGaveOut(session)
    return session
  }

  /** A failed write ends this operation; the next operation still gets its own attempt. */
  record(session: HostedSession, write: () => void, table = 'events'): void {
    this.host.writeRecord(session.id, table, write)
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

  /**
   * Close every session bound to one surface (its window went away or reloaded).
   *
   * Over the SLOTS, so a session whose provider is still starting for that window goes too (062).
   * It used to read `session.sink.ownerId` off the registered session, which is a field that does
   * not exist yet during the interval a window is most likely to disappear in — the user opening a
   * conversation and immediately closing the window.
   */
  async closeSessionsForOwner(
    ownerId: string,
    /**
     * The surface went in a way the person comes back from: its page process ended while its window
     * stays, and the person's ordinary open loads it again; or, on a Mac, the person closed the
     * window while the app stays open, and a Dock click opens a new one (729). Either way a running
     * conversation it started or reopened is let go, as a claimed one is, rather than ended with it,
     * so its turn goes on and the window that comes back takes it again. ⛔ Quit is not one of these:
     * it ends every conversation through the host's closeAll.
     */
    ending?: 'it-comes-back',
  ): Promise<void> {
    // ⛔ **The mark goes on BEFORE the snapshot, and synchronously** (265 §1, from 259 lens B finding
    // 1). This method reads `slots` ONCE and closes what it saw — which is right for the sessions it
    // can see and blind to a reopen that has not reserved one yet. Nothing here re-scans, and adding
    // a re-scan would only move the window rather than close it: the fact that has to exist is
    // *"this owner is gone"*, and it has to be true from this line onwards for every waiter, the ones
    // in flight and the ones a command queued behind this call. See {@link ownedWaits}.
    //
    // ⚠️ **A `for` and not a `filter`**: the mark must be set on the live objects, not on copies of
    // them. It is also why `released` is mutable state rather than a set membership — an entry the
    // waiter deletes on its own way out must not be resurrectable by a second release.
    for (const waiting of this.host.ownedWaits()) {
      if (waiting.ownerId === ownerId) waiting.released = true
    }
    // ⚑ A window that went or reloaded has no conversation open: none of what it looked at is
    // shown to it again until it looks again.
    for (const sessionId of [...this.host.lookingAtItsRecord().keys()]) {
      this.host.stopLooking(sessionId, ownerId)
    }
    // 🔴 **Two answers, decided by how the session came to exist** (336 §2.3). ⛔ A session this
    // surface STARTED goes away with it — 062's whole point, and the reason this method walks slots
    // rather than sessions. ⚠️ A session it merely CLAIMED does not: it was running before this
    // window existed and it is still running, so the window's departure takes back the claim and
    // nothing else. See {@link SessionSlot.bornWithoutASurface}.
    //
    // ⚑ **Released synchronously, inside the same pass that set the marks above**, so a session is
    // never briefly still owned by a surface this method has already declared gone.
    //
    // ⛔ **`ownerId`, and a commander is deliberately not looked for** (340). *"Whose departure ends
    // it"* is the third of the three questions `ownerId` answers, and a caller with no surface
    // answers NO to it: an agent that spawned a session and then went away must not take the
    // conversation with it, or *"give this agent a task"* would mean *"and kill it when you stop
    // asking"*. There is nothing to add here — a commanded, unowned slot has `ownerId === null` and
    // this loop already walks past it — and the test that presses it is the point of saying so.
    const owned: SessionSlot[] = []
    for (const slot of this.host.slots().values()) {
      if (slot.ownerId !== ownerId) continue
      // ⛔ **661 · a slot still STARTING is closed, whatever it was born as** (found by this
      // dispatch's review). Before `661` a window only ever owned a surface-less slot after a
      // CLAIM, which needs a live session; a window's REOPEN of an agent's child is now one too, and
      // releasing it mid-launch would register the session with the departed window's sink — the
      // owner/sink split {@link release} exists to prevent. ⚑ Closing it cancels the reopen, which
      // is what that race did before `661`, and the conversation stays exactly as it was.
      if (slot.session === null) {
        owned.push(slot)
        continue
      }
      if (slot.bornWithoutASurface || ending === 'it-comes-back') this.host.release(slot)
      else owned.push(slot)
    }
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
