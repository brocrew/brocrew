import type { RuntimeHostDeps } from '../host-dependencies'
import type { ScheduleLevel } from '../../../shared/agent-state-contracts'
import type { WorkRecoveryEvent } from '../../../shared/reconciliation-contracts'
import {
  PROVIDER_NAME,
  type ProvidersChangedMessage,
  type RuntimeEventMessage,
} from '../../../shared/runtime-ipc'
import type { CalendarSource } from '../../../shared/schedule-wake'
import type { OpenTurn } from '../../db/session-store'
import { providerAuthPolicies } from '../../providers/index'
import type { CompactionRequest } from '../compact-conversation'
import { CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import { toWireEvent } from '../event-wire'
import { promptUpdatesFor } from '../kept-prompt-start'
import { canBeWrittenLater, RecordWriteFailed } from '../record-write'
import { receiptStamp } from '../schedule-evidence'
import { eventInWords } from '../server-tool-words'
import type { SessionEnding, WhatAFailedTurnWasFor } from '../session-disclosures'
import { couldNotStart, stoppedUnexpectedly } from '../session-unavailable'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  happenedAt,
  isToldAgain,
  RemoteSessionDisconnected,
  rowOfEvent,
  wasStored,
} from '@brobot2/runtime/remote'
import { type HostedSession, TURN_ENDINGS } from './hosted-session'
import { compactionClearsContext } from './reopens'
import { ContextSizes } from './context-sizes'
import {
  endsOnlyProviderWork,
  type ProviderUsageEvent,
  type RuntimeEvent,
  type TurnLimit,
} from '@brobot2/runtime'
import { onAServer, type Provider } from '@brobot2/shared'
import type { QuestionDelivery } from './question-delivery'
import type { StallNotices } from './stall-notices'
import type { ServiceStarts } from './service-starts'
import type { TheAssistant } from '../the-assistant'

/** What EventDelivery reaches in RuntimeHost, each read only when called. */
interface EventDeliveryHost {
  scheduleSave(id: string): Promise<unknown> | undefined
  isClosing(): boolean
  stateMayHaveMoved(id: string): void
  streamBroke(session: HostedSession): void
  finishStream(session: HostedSession, ending: SessionEnding): Promise<void>
  confirmedTurn(session: HostedSession): void
  aReopenIsBeingDecidedFor(): Map<string, number>
  aTurnWentIn(): WeakSet<HostedSession>
  deliveryFailures(): { session: HostedSession; errors: RecordWriteFailed[] } | null
  itsStreamBroke(): WeakSet<HostedSession>
  providerFailedWith(): Map<string, string>
  providerLimitFacts(): CurrentProviderLimitFacts
  providerLimitLives(): Map<string, { readonly provider: Provider; readonly life: object }>
  rejectedMachineLogins(): Map<string, object>
  waitsForAReset(provider: Provider): boolean
  setDeliveryFailures(value: { session: HostedSession; errors: RecordWriteFailed[] } | null): void
  forgetTheWalls(): void
  theProgramLoginReaches(session: HostedSession): boolean
  aScheduleRowWasKept: ServiceStarts['aScheduleRowWasKept']
  aWindowSeesIt(session: HostedSession): boolean
  compactBeforeTheNextInput(session: HostedSession): void
  emit(session: HostedSession, message: RuntimeEventMessage): void
  endItsOwnWordsAfterAStop(session: HostedSession): void
  endOnAMovedSignIn(session: HostedSession, wasFor: WhatAFailedTurnWasFor): Promise<void>
  flushQueued(session: HostedSession): void
  forgetARefusedLogin(key: string | null, provider: Provider): boolean
  isCurrentLife(session: HostedSession): boolean
  itsCalendar(): CalendarSource
  keepAWindowFirstSeen(): void
  keepWhatALimitCut(session: HostedSession, turn: OpenTurn, limit: TurnLimit): void
  keepWhatItsProgramCut(session: HostedSession): boolean
  settleUsageRefusableInput(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
    at: number,
  ): void
  lookAtTheLimitAgain(provider: Provider): void
  markItsProvidersReset(session: HostedSession, at: number): RuntimeEventMessage[]
  noteStaleEvent(session: HostedSession): void
  noteTheWindowsSeen(provider: Provider, event: ProviderUsageEvent): void
  noteWhatATurnSaysOfTheKey(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void
  now(): number
  providersMoved(message: ProvidersChangedMessage): void
  aProgramStarted(provider: Provider, connectionId: string): void
  aProgramDidNotStart(provider: Provider, connectionId: string, printed: string | undefined): void
  publishAgentInfoIfChanged(session: HostedSession): void
  publishProviderLimitFactsSoon(conversation?: string): void
  readsAnOlderLogin(session: HostedSession): boolean
  reconcileWork(holders?: ReadonlySet<string>): void
  theWaitOfItsRefusedTurn(conversation: string, at: number): WorkRecoveryEvent | null
  record(session: HostedSession, write: () => void, table?: string): void
  recordLimitAccount(session: HostedSession): void
  recordMemoryNotes(session: HostedSession, at: number): RuntimeEventMessage | null
  recordPlanPhase(session: HostedSession): void
  recordWhatItReportsRunning(session: HostedSession): void
  refusedLoginOfSession(session: HostedSession): string | null
  rememberLedgerOrdinal(session: HostedSession, ordinal: number): void
  reopenForWhatWaits(session: HostedSession): void
  publishStateIfChanged(session: HostedSession): void
  retryAskRecording(session: HostedSession, beforeAnotherRow: boolean): boolean
  routeRequest: QuestionDelivery['routeRequest']
  sayWhatIsScheduled(
    session: HostedSession,
    at: number,
    stated: ScheduleLevel | null,
  ): RuntimeEventMessage | null
  sayWhetherALevelMovedItsWork: StallNotices['sayWhetherALevelMovedItsWork']
  showWriteFailure(session: HostedSession, error: RecordWriteFailed): void
  takeLedgerOrdinal(session: HostedSession): number
  takeTheLevels(session: HostedSession, event: RuntimeEvent): void
  takeTheUsage(session: HostedSession, event: ProviderUsageEvent): void
  takeWhatItsStopEnded(session: HostedSession, event: Extract<RuntimeEvent, { type: 'turn' }>): void
  stopNowIfIdle(conversation: string, why: string): boolean
  tellItWhatCompactedIt(session: HostedSession, request: CompactionRequest): void
  tellWhoeverGaveTheWork(holder: string, happened?: number): void
  theOpenTurnOf(session: HostedSession): OpenTurn | null
  theStateWasAskedFor(conversation: string): void
  wakeForOwedQuestions: QuestionDelivery['wakeForOwedQuestions']
  whatItsTurnWasFor(session: HostedSession): WhatAFailedTurnWasFor
  whatWasPassedOnEnded: TheAssistant['whatWasPassedOnEnded']
}

type EventDeliveryDeps = Pick<RuntimeHostDeps, 'plugins' | 'store'>

/** Delivery of one provider event to its session: the ledger, the sinks and what the event sets off. */
export class EventDelivery {
  private readonly contextSizes = new ContextSizes(() => this.deps.store)

  constructor(
    private readonly readDeps: () => EventDeliveryDeps,
    private readonly host: EventDeliveryHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): EventDeliveryDeps {
    return this.readDeps()
  }

  async pump(session: HostedSession, deliver: (event: RuntimeEvent) => void): Promise<void> {
    let ending: SessionEnding = 'stream-ended'
    let disconnected = false
    try {
      for await (const event of session.handle.events()) {
        // ⛔ **`break`, not `continue`** (293 §3). A pump that has stopped being this conversation's
        // pump has nothing left to do, and leaving the `for await` is also the only way this code
        // can ask the adapter to let its iterator go: the protocol calls `return()` on the way out.
        // ⚠️ `ending` is left where it was on purpose — {@link finalize} is memoized and the
        // finalization that outran this loop has already named the ending. The value only matters
        // on a path where nothing finalized, and there `stream-ended` is the honest word.
        if (!this.host.isCurrentLife(session)) {
          this.host.noteStaleEvent(session)
          break
        }
        const schedulingFrame =
          event.type === 'scheduled_work' || event.type === 'conversation_reset'
        if (schedulingFrame) {
          const pending = this.host.scheduleSave(session.id)
          if (pending !== undefined) {
            await pending
            if (!this.host.isCurrentLife(session)) {
              this.host.noteStaleEvent(session)
              break
            }
          }
        }
        try {
          deliver(event)
        } catch (error) {
          if (!(error instanceof RecordWriteFailed)) throw error
        }
        // Keep allocation and publication of the frame's ordinals together. Its ordinary
        // save can settle after publication, before this pump takes another frame.
        if (schedulingFrame) {
          const pending = this.host.scheduleSave(session.id)
          if (pending !== undefined) await pending
        }
      }
      // It is over there, but not all it said is in the record yet: it is met again for the rest.
      disconnected = session.liveness.current.state === 'disconnected'
    } catch (error) {
      if (
        error instanceof RemoteSessionDisconnected &&
        this.host.isCurrentLife(session) &&
        session.finalizing === null &&
        !this.host.isClosing()
      ) {
        disconnected = true
        console.warn(
          `server conversation ${session.id} lost its link to the server, shown as Disconnected until it is met again: ${errorMessage(error)}`,
        )
        // Its server is there: what is wrong is said beside it.
        if (error.cause instanceof RecordWriteFailed)
          session.itsServerSaid = { detail: error.message }
        session.liveness.disconnect()
        this.host.stateMayHaveMoved(session.id)
        return
      }
      // The quit of one conversation closes the link that all on its server share. They end as it does.
      if (error instanceof RemoteSessionDisconnected && this.host.isClosing()) return
      ending = 'stream-failed'
      this.host.streamBroke(session)
      deliver({
        type: 'error',
        message: `event stream failed: ${errorMessage(error)}`,
        fatal: true,
      })
    } finally {
      // The finalizer waits for this pump to drain, so it must run without being awaited here.
      if (!disconnected) void this.host.finishStream(session, ending)
    }
  }

  deliver(session: HostedSession, given: RuntimeEvent): void {
    const previous = this.host.deliveryFailures()
    const errors: RecordWriteFailed[] = []
    this.host.setDeliveryFailures({ session, errors })
    try {
      const event = this.contextSizes.sized(session.id, session.connection.id, given)
      this.deliverEvent(session, event, errors)
      if (given.type === 'turn' || given.type === 'status') this.host.confirmedTurn(session)
    } catch (error) {
      // Its server tells it again, so what comes after it is not written before it.
      if (error instanceof RecordWriteFailed && canBeWrittenLater(error) && isToldAgain(given)) {
        errors.length = 0
        throw new RemoteSessionDisconnected(error)
      }
      throw error
    } finally {
      this.host.setDeliveryFailures(previous)
      if (previous?.session === session) previous.errors.push(...errors)
      else for (const error of errors) this.host.showWriteFailure(session, error)
    }
  }

  private deliverEvent(
    session: HostedSession,
    event: RuntimeEvent,
    failures: RecordWriteFailed[],
  ): void {
    const keepGoing = <T>(step: () => T, fallback: T): T => {
      try {
        return step()
      } catch (error) {
        if (!(error instanceof RecordWriteFailed)) throw error
        return fallback
      }
    }

    if (!this.host.isCurrentLife(session)) {
      this.host.noteStaleEvent(session)
      return
    }
    if (event.type === 'session' || event.type === 'error' || event.type === 'turn')
      this.host.recordLimitAccount(session)

    if (
      event.type === 'turn' &&
      event.state === 'completed' &&
      event.onAKey !== true &&
      !this.host.readsAnOlderLogin(session) &&
      this.host.theProgramLoginReaches(session)
    ) {
      this.host.forgetARefusedLogin(this.host.refusedLoginOfSession(session), session.provider)
    }

    const compactingAsItCame = session.explicitCompaction
    session.liveness.observe(event)
    // A fragment a later event states whole: proof the provider is working, and nothing to keep.
    if (event.type === 'unknown' && event.passing === true) return wasStored(event)
    this.host.retryAskRecording(session, true)
    if (event.type === 'provider_turn') {
      session.personalHandover++
      session.personalWorkTurn = null
      this.host.aTurnWentIn().add(session)
    }
    if (event.type === 'turn') this.host.takeWhatItsStopEnded(session, event)
    // …and what it says about the saved key: refused for billing, or working again.
    if (event.type === 'turn') this.host.noteWhatATurnSaysOfTheKey(session, event)
    if (
      event.type === 'scheduled_work' &&
      (event.jobs !== undefined ||
        event.receipt?.action === 'create' ||
        event.receipt?.action === 'cancel')
    ) {
      session.providerSpokeOfItsJobs = true
    }
    if (event.type === 'provider_usage') {
      this.host.noteTheWindowsSeen(session.provider, event)
      if (!this.host.readsAnOlderLogin(session)) this.host.takeTheUsage(session, event)
      this.host.keepAWindowFirstSeen()
      return wasStored(event)
    }
    if (event.type === 'turn' && event.state === 'completed' && session.itRetriedRejectedLogin) {
      delete session.itRetriedRejectedLogin
      delete session.itCarriedOnAfterARepair
    }
    if (
      event.type === 'turn' &&
      event.loginRefused === true &&
      !onAServer(session.connection) &&
      session.itRetriedRejectedLogin !== true &&
      event.onAKey !== true &&
      session.diedOnAStaleSignIn !== true &&
      session.handle.checkSignIn !== undefined
    ) {
      this.host
        .aReopenIsBeingDecidedFor()
        .set(session.id, (this.host.aReopenIsBeingDecidedFor().get(session.id) ?? 0) + 1)
      void this.host.endOnAMovedSignIn(session, this.host.whatItsTurnWasFor(session))
    }
    if (
      event.type === 'error' &&
      event.cause === 'auth' &&
      event.onAKey !== true &&
      providerAuthPolicies[session.provider].remembersRejectedMachineLogin &&
      !this.host.readsAnOlderLogin(session) &&
      this.host.theProgramLoginReaches(session)
    ) {
      const refusedLogin = this.host.refusedLoginOfSession(session)
      if (refusedLogin !== null) {
        this.host.rejectedMachineLogins().set(refusedLogin, {})
        this.host.providersMoved({ what: 'login', provider: session.provider })
      }
    }
    if (event.type === 'session' && event.state !== 'ended')
      this.host.aProgramStarted(session.provider, session.connection.id)
    if (event.type === 'error' && event.didNotStart !== undefined)
      this.host.aProgramDidNotStart(
        session.provider,
        session.connection.id,
        event.didNotStart.printed,
      )
    // Existing stale-login handling is unchanged outside the one rejected-turn retry.
    if (event.type === 'error' && event.fatal && !onAServer(session.connection)) {
      const canRenewRejected =
        (event.cause === 'auth_stale' || event.cause === 'auth') &&
        event.onAKey !== true &&
        session.itRetriedRejectedLogin !== true &&
        session.diedOnAStaleSignIn !== true &&
        session.renewal?.renewRejected !== undefined
      if (
        (event.cause === 'auth_stale' && session.itRetriedRejectedLogin !== true) ||
        canRenewRejected
      ) {
        if (canRenewRejected) {
          session.renewItsRejectedLogin = true
          const refusedLogin = this.host.refusedLoginOfSession(session)
          session.rejectedLoginToRenew =
            refusedLogin === null ? undefined : this.host.rejectedMachineLogins().get(refusedLogin)
        }
        session.diedOnAStaleSignIn = true
        session.whatItsFailedTurnWasFor = this.host.whatItsTurnWasFor(session)
        this.host
          .aReopenIsBeingDecidedFor()
          .set(session.id, (this.host.aReopenIsBeingDecidedFor().get(session.id) ?? 0) + 1)
      }
    }
    if (event.type === 'background_work' && event.ended !== undefined) {
      const ended = event.ended
      const earlier = session.finishedSinceItsLastTurn.some((one) => one.id === ended.id)
      session.finishedSinceItsLastTurn = earlier
        ? session.finishedSinceItsLastTurn.map((one) =>
            one.id === ended.id ? { ...one, ...ended } : one,
          )
        : [...session.finishedSinceItsLastTurn, ended]
    }
    if (event.type === 'error' && event.fatal && !this.host.providerFailedWith().has(session.id)) {
      this.host
        .providerFailedWith()
        .set(
          session.id,
          event.didNotStart !== undefined
            ? couldNotStart(PROVIDER_NAME[session.provider])
            : event.programStopped !== undefined
              ? `${stoppedUnexpectedly(PROVIDER_NAME[session.provider])} Try again.`
              : `Your message did not go in: ${event.message}`,
        )
    }
    const startsAgain =
      event.type === 'error' &&
      event.fatal &&
      event.cause !== 'auth_stale' &&
      event.cause !== 'auth' &&
      event.billingRefused !== true &&
      event.endedByItsAdapter !== true &&
      !this.host.itsStreamBroke().has(session) &&
      this.host.keepWhatItsProgramCut(session)
    if (event.type === 'error' && event.programStopped !== undefined && !startsAgain)
      session.itsProgramStoppedForGood = true
    if (event.type === 'provider_commands') {
      session.commands = {
        commands: event.commands,
        prefix: event.prefix,
        ...(event.dropped === undefined ? {} : { dropped: event.dropped }),
      }
    }
    if (event.type === 'context_reading') session.latestContext = event.reading
    if (compactionClearsContext(event)) {
      session.latestContext = { kind: 'unknown' }
    }
    if (event.type === 'permission_request' && event.cancelStopsNothing === true) {
      session.cancelsThatStopNothing.add(event.id)
    }
    if (event.type === 'request_resolved') {
      session.cancelsThatStopNothing.delete(event.id)
      session.openCards.delete(event.id)
    }
    if (event.type === 'turn') session.stopStillAsked = null
    if (event.type === 'turn') session.cancelsThatStopNothing.clear()
    // ⚑ A card can outlive its turn while the provider still waits on it, so the wait ending is
    // what lets the cards go, as the window's transcript does.
    if (event.type === 'status' && event.state !== 'waiting_permission') session.openCards.clear()
    if (event.type === 'error' || event.type === 'provider_limit_clear' || event.type === 'turn') {
      this.host.forgetTheWalls()
    }
    if (event.type === 'provider_limit_clear') {
      const provider = session.provider
      if (this.host.waitsForAReset(provider))
        queueMicrotask(() => this.host.lookAtTheLimitAgain(provider))
    }
    const contextRebuilt =
      event.type === 'conversation_reset' ||
      (event.type === 'compaction' && event.parentToolCallId === undefined)
    const rejected =
      event.type === 'turn' && event.state === 'failed' && event.wordOf === 'this-app'
    if (contextRebuilt || (rejected && session.turnOpened)) {
      session.turnBlockSnapshot = {
        ...session.turnBlockSnapshot,
        promptUpdates: contextRebuilt
          ? session.promptStartBaseline.updates
          : promptUpdatesFor(this.deps.store, session.id, session.promptStartBaseline, true),
        currentWork: null,
        shown: null,
        dueReminders: null,
      }
    }
    if (event.type === 'compaction' || rejected) {
      session.firstTurnLead = session.lifeLead
      session.firstTurnLeadIs = 'whole'
    }
    // Stamped once, here, and used for both the ledger row and the message: "when did this
    // happen" has to be a single answer (Slice 2 · 001).
    const happened = happenedAt(event)
    const at = happened ?? this.host.now()
    const said = eventInWords(session.provider, event, this.deps.plugins)
    const wire = toWireEvent(
      session.provider,
      ((event.type === 'error' && (event.billingRefused === true || event.cause !== undefined)) ||
        (event.type === 'turn' && event.refusedOver === 'version')) &&
        onAServer(session.connection)
        ? { ...event, onAServer: true }
        : event.type === 'scheduled_work' && event.receipt !== undefined
          ? {
              ...event,
              receipt: { ...event.receipt, stamp: receiptStamp(this.host.itsCalendar()) },
            }
          : startsAgain && event.type === 'error' && event.programStopped !== undefined
            ? { ...event, programStopped: { startsAgain: true } }
            : event.type === 'turn' &&
                event.state === 'failed' &&
                session.itsProgramStoppedForGood === true
              ? {
                  ...event,
                  // Told to whoever gave the work.
                  providerFailure: {
                    message: stoppedUnexpectedly(PROVIDER_NAME[session.provider]),
                  },
                }
              : said,
    )
    this.host.takeTheLevels(session, event)
    const wasReplying = session.beingDone.current.streaming
    session.beingDone.observe(said, at)
    if (
      session.beingDone.current.streaming !== wasReplying &&
      session.handle.status() !== 'working'
    )
      this.host.theStateWasAskedFor(session.id)
    const workAncestry = session.workAncestry.observe(wire)
    if (wire.type === 'conversation_reset') session.ancestrySeed = undefined
    const cutByALimit =
      event.type === 'turn' && event.state === 'failed' && event.limit !== undefined
        ? this.host.theOpenTurnOf(session)
        : null
    const ordinal = this.host.takeLedgerOrdinal(session)
    if (wire.type === 'permission_request' || wire.type === 'user_input_request') {
      session.openCards.set(wire.id, { asked: wire, at, ordinal })
    }
    session.workAncestry.remember({ event: wire, ordinal, at })
    if (wire.type === 'conversation_reset') session.workAncestryAfter = ordinal
    const row = rowOfEvent(event)
    const waits =
      event.type === 'turn' && event.loginRefused === true
        ? this.host.theWaitOfItsRefusedTurn(session.id, at)
        : null
    let waiting: RuntimeEventMessage | null =
      waits === null
        ? null
        : { sessionId: session.id, ordinal: this.host.takeLedgerOrdinal(session), at, event: waits }
    try {
      // The refusal and its wait are one write, so a crash can't leave the one without the other.
      this.host.record(session, () => {
        this.deps.store.append(session.id, ordinal, wire, at, ...(row === undefined ? [] : [row]))
        if (waiting !== null)
          this.deps.store.append(session.id, waiting.ordinal, waiting.event, waiting.at)
      })
      wasStored(event)
      this.host.rememberLedgerOrdinal(session, waiting?.ordinal ?? ordinal)
      this.host.aScheduleRowWasKept(session.id, ordinal, wire, at)
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) throw error
      if (row !== undefined && canBeWrittenLater(error)) throw error
      waiting = null
    }
    if (cutByALimit !== null && event.type === 'turn' && event.limit !== undefined) {
      this.host.keepWhatALimitCut(session, cutByALimit, event.limit)
    }
    const life = this.host.providerLimitLives().get(session.id)?.life
    if (life !== undefined && !this.host.readsAnOlderLogin(session)) {
      if (this.host.providerLimitFacts().observe(session.id, life, session.provider, event, at))
        this.host.publishProviderLimitFactsSoon(session.id)
    }
    keepGoing(() => this.host.recordPlanPhase(session), undefined)

    const note =
      event.type === 'status' && TURN_ENDINGS.has(event.state)
        ? keepGoing(() => this.host.recordMemoryNotes(session, at), null)
        : null
    const listing =
      wire.type === 'scheduled_work'
        ? keepGoing(
            () =>
              this.host.sayWhatIsScheduled(
                session,
                at,
                wire.jobs === undefined ? null : { jobs: wire.jobs, dropped: wire.dropped ?? 0 },
              ),
            null,
          )
        : null
    const reset =
      event.type === 'conversation_reset'
        ? keepGoing(() => this.host.markItsProvidersReset(session, at), [])
        : []
    if (event.type === 'status' && TURN_ENDINGS.has(event.state)) {
      session.turnsEnded += 1
      session.aPersonsWordsOpenedIt = false
      session.finishedSinceItsLastTurn = []
      session.itsWorkWasReadBeforeItsWords = false
    }

    if (event.type === 'turn' || event.type === 'status') {
      keepGoing(() => this.host.tellWhoeverGaveTheWork(session.id, happened), undefined)
      if (event.type === 'turn' || (event.type === 'status' && TURN_ENDINGS.has(event.state)))
        keepGoing(() => this.host.reconcileWork(new Set([session.id])), undefined)
    }
    if (event.type === 'status' && event.state === 'working' && !session.turnOpened) {
      session.itsWorkWasReadBeforeItsWords = true
    }
    if (
      event.type === 'background_work' ||
      (event.type === 'scheduled_work' && event.jobs !== undefined)
    ) {
      keepGoing(() => this.host.sayWhetherALevelMovedItsWork(session, event), undefined)
    }

    const routed = keepGoing(() => this.host.routeRequest(session, event, wire), null)
    keepGoing(() => this.host.recordWhatItReportsRunning(session), undefined)

    if (this.host.aWindowSeesIt(session)) {
      const ancestry = session.workAncestry.delivery(wire, workAncestry)
      this.host.emit(session, {
        sessionId: session.id,
        ordinal,
        at,
        event: wire,
        ...(ancestry === undefined
          ? {}
          : { workAncestry: { ...ancestry, after: session.workAncestryAfter } }),
      })
      if (waiting !== null) this.host.emit(session, waiting)
      if (listing !== null) this.host.emit(session, listing)
      for (const row of reset) this.host.emit(session, row)
      if (note !== null) this.host.emit(session, note)
      // The provider reports its model/effort asynchronously, and can REROUTE mid-session. Liveness
      // only publishes on a state change, so without this the panel would keep showing the model the
      // session started with (081).
      this.host.publishAgentInfoIfChanged(session)
      if (routed !== null) this.host.emit(session, routed)
    }
    if (compactingAsItCame !== undefined && session.explicitCompaction === compactingAsItCame) {
      if (
        event.type === 'compaction' &&
        event.trigger === 'manual' &&
        event.parentToolCallId === undefined
      ) {
        const request = session.explicitCompaction
        delete session.explicitCompaction
        keepGoing(() => this.host.tellItWhatCompactedIt(session, request), undefined)
      } else if (event.type === 'turn' && !endsOnlyProviderWork(event)) {
        delete session.explicitCompaction
      }
    }
    for (const error of failures.splice(0)) this.host.showWriteFailure(session, error)
    if (event.type === 'turn') {
      if (!endsOnlyProviderWork(event)) {
        keepGoing(() => this.host.settleUsageRefusableInput(session, event, at), undefined)
        for (const by of session.passedOnBy ?? [])
          keepGoing(() => this.host.whatWasPassedOnEnded(session.id, wire, by), undefined)
        delete session.passedOnBy
      }
      if (event.state === 'completed') delete session.refusedUnsent
      session.refusedOnItsServer = event.loginRefused === true && onAServer(session.connection)
      if (event.state === 'completed' || event.state === 'interrupted') {
        session.questionWakeDue = { at, completed: event.state === 'completed' }
      } else delete session.questionWakeDue
    }
    if (event.type === 'status' && TURN_ENDINGS.has(event.state)) {
      const wake = session.questionWakeDue
      delete session.questionWakeDue
      if (event.state === 'idle') {
        if (!this.host.aReopenIsBeingDecidedFor().has(session.id))
          this.host.compactBeforeTheNextInput(session)
        if (wake !== undefined) this.host.wakeForOwedQuestions(session, wake)
        this.host.endItsOwnWordsAfterAStop(session)
        this.host.flushQueued(session)
        // The next message starts it on the sign-in the server has by then.
        if (session.refusedOnItsServer)
          this.host.stopNowIfIdle(session.id, 'its server’s sign-in was refused')
      }
    }
    if (event.type === 'background_work') this.host.reopenForWhatWaits(session)
    // What words held for a changed sign-in wait for can have moved with it.
    if (
      session.itsSignInMovedOn === true &&
      (event.type === 'status' || event.type === 'background_work')
    )
      this.host.publishStateIfChanged(session)
  }
}
